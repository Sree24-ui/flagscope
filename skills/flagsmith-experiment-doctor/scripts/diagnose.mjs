#!/usr/bin/env node
// READ-ONLY. Diagnoses Flagsmith experimentation instrumentation using the Flagsmith CLI + a static scan of the repo.
// Usage: node diagnose.mjs --env <sdk-env-key> [--project <id>] [--api-url <origin>] [--repo .]
// Prints one JSON object. status: clean | problems_found | incomplete | auth_required | cli_missing | unreachable | context_required | context_error
import { readFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import { api, apiAll, cli, codeMask, ctx, isMain, isProductionName, lev, lineOf, objectLiteralAfterParen, readUtf8Strict, redact, safeWrite, SAFE_NAME, SAFE_VALUE, sha, sha256, walk } from './lib.mjs'

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 && process.argv[i + 1] !== undefined && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : d }
const AUTH_NEXT = 'Ask the user to run `flagsmith login` (Cloud) or export FLAGSMITH_API_KEY_<host> with a Master API key for self-hosted, in their own shell. Never ask them to paste a key into chat.'
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const isCloudHost = (origin) => { try { const h = new URL(origin).hostname; return h === 'flagsmith.com' || h.endsWith('.flagsmith.com') } catch { return false } }

export function diagnose({ env, project, apiUrl, repo = '.' }) {
  const c = ctx({ env, project, apiUrl })
  const out = { tool: 'flagsmith-experiment-doctor', mutated: false }
  const failure = (r, what) => {
    if (r.code === 'ENOENT') return { ...out, status: 'cli_missing', error: r.error, next: 'Install the official CLI (`npm i -g @flagsmith/cli`, or `brew install Flagsmith/tap/flagsmith`) or set FLAGSMITH_BIN to its path.' }
    if (r.code === 'ETIMEDOUT') return { ...out, status: 'unreachable', error: `${what}: timed out`, next: 'Check that the Flagsmith server is reachable and try again.' }
    return null
  }

  // 0. The CLI and its credentials (handled by the CLI; this skill never sees or stores a credential)
  const auth = cli(c, ['auth', 'status'], { json: false })
  if (!auth.ok) return failure(auth, 'auth status') ?? { ...out, status: 'auth_required', error: auth.error, next: AUTH_NEXT }
  if (!c.env) return { ...out, status: 'context_required', next: 'Pass --env <SDK environment key> (or set FLAGSMITH_ENVIRONMENT).' }
  if (!/^[A-Za-z0-9]{10,40}$/.test(c.env)) return { ...out, status: 'context_error', error: 'the environment key is the public SDK key (letters and digits only)' }
  const envInfo = api(c, `/api/v1/environments/${c.env}/`, '{name,project}')
  if (!envInfo.ok || !envInfo.out?.name) {
    const raw = envInfo.ok ? cli(c, ['api', `/api/v1/environments/${c.env}/`], { json: false }) : envInfo
    const error = redact(raw.error ?? 'empty response')
    return failure(raw, 'environment lookup') ?? (/key|token|credential|unauthor|401|403|login/i.test(error) ? { ...out, status: 'auth_required', error, next: AUTH_NEXT } : { ...out, status: 'context_error', error })
  }
  const environment = String(envInfo.out.name)
  const projectId = String(c.project ?? envInfo.out.project)
  if (!/^\d+$/.test(projectId)) return { ...out, status: 'context_error', error: 'project must be a numeric id' }
  c.project = projectId

  const findings = [], fixes = [], checked = [], skipped = []
  const add = (f) => findings.push(f)
  const incomplete = (why) => skipped.push(why)

  // 1. Server facts, trimmed with --jq (a few hundred bytes instead of full API payloads)
  const exps = apiAll(c, `/api/v1/environments/${c.env}/experiments/`, 'select(.status=="running" or .status=="created" or .status=="paused")|{id,name,status,flag:.feature.name,fid:.feature.id}')
  const metrics = apiAll(c, `/api/v1/environments/${c.env}/experiment-metrics/`, '{id,name,event:.definition.event}')
  const wh = api(c, `/api/v1/environments/${c.env}/warehouse-connections/`, '[.[]|{id,type:.warehouse_type,status}]')
  const bad = [exps, metrics, wh].find((r) => !r.ok)
  if (bad) return failure(bad, 'experiment lookup') ?? { ...out, status: 'context_error', error: redact(bad.error), hint: 'Is EXPERIMENTATION_ENABLED=true on a self-hosted API, and is the key a Master API key?' }
  if (!Array.isArray(wh.out)) return { ...out, status: 'context_error', error: 'unexpected warehouse response' }
  const expList = exps.items.filter((e) => e && typeof e.flag === 'string')
  const metricEvents = metrics.items.map((m) => m?.event).filter((e) => typeof e === 'string')
  const metricsComplete = metrics.complete
  if (!exps.complete) incomplete('experiments list has more pages than were read')
  if (!metricsComplete) incomplete('metrics list has more pages than were read; event-name fixes are disabled')
  const connected = wh.out.find((w) => w.status === 'connected')
  const stored = connected ? api(c, `/api/v1/environments/${c.env}/warehouse-connections/${connected.id}/events/`, '(.events // [])') : { ok: true, out: [] }
  const storedNames = stored.ok && Array.isArray(stored.out) ? stored.out : null
  if (connected && storedNames === null) incomplete('warehouse events could not be read')
  const expFlags = [...new Set(expList.map((e) => e.flag))]

  // 2. Server-side checks
  checked.push('warehouse')
  if (!connected) add({ id: 'warehouse', sev: 'fail', msg: 'No connected warehouse: experiment events have nowhere to be stored.', fix: 'manual: Environment settings -> Warehouse -> enable "Flagsmith database" (needs EXPERIMENTATION_ENABLED=true)' })
  // Naming a variant is a PROJECT-wide change (options belong to the feature), so look at every environment of the project.
  const envs = apiAll(c, `/api/v1/environments/?project=${projectId}`, '{name}')
  const envNames = envs.ok ? envs.items.map((e) => String(e?.name ?? '')) : []
  // Fail closed: if we cannot see every environment of the project, we cannot rule out that one is production.
  const envsUnknown = !envs.ok || !envs.complete
  if (envsUnknown) incomplete('could not list all environments of the project; treated as production-affecting (fail closed)')
  const productionEnvironments = [...new Set([environment, ...envNames])].filter(isProductionName)
  const isProduction = productionEnvironments.length > 0 || envsUnknown
  if (envsUnknown && !productionEnvironments.length) productionEnvironments.push('(unknown: environment list unavailable)')

  for (const flag of expFlags) {
    checked.push(`variant-key:${flag}`)
    if (!SAFE_NAME.test(flag)) { add({ id: `variant-check:${flag.slice(0, 40)}`, sev: 'warn', msg: 'A flag name is not a plain identifier, so its variants were not examined.', fix: 'manual' }); incomplete(`flag "${flag.slice(0, 40)}" skipped`); continue }
    const fid = expList.find((e) => e.flag === flag).fid
    const vs = cli(c, ['feature', 'variant', 'list', flag, '--jq', '[.[]|{id,value,weight,key}]'])
    if (!vs.ok || !Array.isArray(vs.out)) { add({ id: `variant-check:${flag}`, sev: 'fail', msg: `Could not read the variants of ${flag} (${redact(vs.error ?? 'unexpected output')}), so naming was not checked.`, fix: 'manual: retry, or check the variants in the Flagsmith UI' }); incomplete(`variants of ${flag}`); continue }
    for (const o of vs.out.filter((x) => x && !x.key)) {
      const id = `variant-key:${flag}:${o.id}`
      if (typeof o.value !== 'string' || !SAFE_VALUE.test(o.value) || !Number.isInteger(o.id) || !Number.isFinite(o.weight) || !Number.isInteger(fid)) { add({ id, sev: 'fail', msg: `A variant of ${flag} has no name (key), and its value is not a plain word, so no automatic fix is offered.`, fix: 'manual: set the variant key in the Flagsmith UI' }); continue }
      const key = o.value.toLowerCase().replace(/[^a-z0-9_-]+/g, '_')
      add({ id, sev: 'fail', msg: `Variant "${o.value}" of ${flag} has no name (key). Its exposures are stored with an empty value.`, fix: 'cli' })
      // `feature variant update --key` sends PATCH, which returns HTTP 500 on Flagsmith 2.295.x (upstream bug). The same
      // official CLI's `api` command can PUT the full option instead; weight is sent unchanged so the split is not touched.
      // -f sends a raw string: a server-supplied value such as "@/etc/passwd" can never be read as a file (-F would).
      const argv = ['api', `api/v1/projects/${projectId}/features/${fid}/mv-options/${o.id}/`, '-X', 'PUT', '-F', `feature=${fid}`, '-f', 'type=unicode', '-f', `string_value=${o.value}`, '-f', `key=${key}`, '-F', `default_percentage_allocation=${o.weight}`]
      fixes.push({ id, kind: 'cli', risk: `low, but PROJECT-wide: the variant name is shared by every environment of the project${envNames.length ? ` (${envNames.join(', ')})` : ''}; served values and traffic weights are unchanged`, argv, preview: `flagsmith ${argv.join(' ')}`, project: projectId, env: c.env })
    }
  }
  if (!expList.length) add({ id: 'no-experiment', sev: 'info', msg: 'No created/running/paused experiment in this environment.' })

  // 3. Static scan of the repo (read-only; comments and strings are not code)
  const root = resolve(repo)
  const files = walk(root)
  skipped.push(...files.skipped.slice(0, 20).map((s) => `scan: ${s}`))
  const base = c.apiUrl ?? ''
  const flagRe = expFlags.length ? new RegExp(`\\b(\\w+)\\.getValue\\(\\s*(['"])(${expFlags.map(esc).join('|')})\\2\\s*\\)`, 'g') : null
  let sawInit = false, scanned = 0
  const seen = new Map() // occurrence counters for stable ids
  const occ = (k) => { const n = (seen.get(k) ?? 0) + 1; seen.set(k, n); return n }
  for (const f of files.files) {
    const rel = relative(root, f)
    const rd = readUtf8Strict(f)
    if (!rd) { skipped.push(`scan: ${rel}: not valid UTF-8 (left untouched)`); continue }
    const src = rd.text, fileSha = sha256(rd.buf), mask = codeMask(src)
    scanned++
    const code = (idx) => mask[idx] === 1
    for (const m of src.matchAll(/\b(\w+)\.init\s*\(/g)) {
      if (!code(m.index)) continue
      const lit = objectLiteralAfterParen(src, m.index + m[0].length - 1, mask); if (!lit || !/environment(ID|Id)/.test(lit.text)) continue
      sawInit = true
      const line = lineOf(src, m.index)
      const enableM = lit.text.match(/enableEvents\s*:\s*true/)
      const urlM = lit.text.match(/eventsApiUrl\s*:\s*(['"])([^'"`$\n]*)\1/)
      const urlDynamic = /eventsApiUrl\s*:/.test(lit.text) && !urlM
      if (expList.length && !enableM) add({ id: `events-disabled:${rel}`, sev: 'fail', msg: `${rel}:${line} init() has no enableEvents: true; the running experiment records nothing.`, fix: 'manual: add `enableEvents: true` and eventProcessorConfig.eventsApiUrl to init()' })
      if (enableM && base && !isCloudHost(base)) {
        const want = `${base}/api/`
        if (urlDynamic) { add({ id: `events-url:${rel}:dynamic`, sev: 'warn', msg: `${rel}:${line} eventsApiUrl is computed at runtime, so it was not checked against ${want}.`, fix: 'manual' }); incomplete(`${rel}: dynamic eventsApiUrl`) }
        else if (!urlM && !/eventProcessorConfig/.test(lit.text)) {
          const id = `events-url:${rel}:${occ('url:' + rel)}`
          const off = lit.start + enableM.index
          add({ id, sev: 'fail', msg: `${rel}:${line} events go to Flagsmith Cloud by default; this is a self-hosted setup (${base}).`, fix: 'edit' })
          fixes.push({ id, kind: 'edit', risk: 'low (config only)', file: rel, fileSha, offset: off, find: enableM[0], replace: `enableEvents: true, eventProcessorConfig: { eventsApiUrl: '${want}' }`, preview: `${rel}:${line}  enableEvents: true  ->  + eventProcessorConfig.eventsApiUrl '${want}'` })
        } else if (urlM && urlM[2] !== want) {
          let sameOrigin = false; try { sameOrigin = new URL(urlM[2]).origin === new URL(base).origin } catch { /* relative or malformed: cannot judge */ }
          if (sameOrigin || /events\.api\.flagsmith\.com/.test(urlM[2])) {
            const id = `events-url:${rel}:${occ('url:' + rel)}`
            add({ id, sev: 'fail', msg: `${rel}:${line} eventsApiUrl "${urlM[2]}" is not where this server receives events ("${want}").`, fix: 'edit' })
            fixes.push({ id, kind: 'edit', risk: 'low (config only)', file: rel, fileSha, offset: lit.start + urlM.index, find: urlM[0], replace: urlM[0].replace(urlM[2], want), preview: `${rel}:${line}  eventsApiUrl "${urlM[2]}" -> "${want}"` })
          } else if (!/^https?:/.test(urlM[2])) { add({ id: `events-url:${rel}:relative`, sev: 'warn', msg: `${rel}:${line} eventsApiUrl "${urlM[2]}" is relative; not checked.`, fix: 'manual' }); incomplete(`${rel}: relative eventsApiUrl`) }
        }
      }
    }
    if (flagRe) for (const m of src.matchAll(flagRe)) {
      if (!code(m.index)) continue
      const id = `getvalue:${rel}:${m[3]}#${occ('gv:' + rel + m[3])}`, line = lineOf(src, m.index)
      const replace = `${m[1]}.getExperimentFlag(${m[2]}${m[3]}${m[2]})?.value`
      add({ id, sev: 'fail', msg: `${rel}:${line} reads experiment flag "${m[3]}" with getValue(); this never records an exposure.`, fix: 'edit' })
      fixes.push({ id, kind: 'edit', risk: 'low (same value, now records the exposure)', file: rel, fileSha, offset: m.index, find: m[0], replace, preview: `${rel}:${line}  ${m[0]}  ->  ${replace}` })
    }
    if (metricEvents.length) for (const m of src.matchAll(/\b(\w+)\.trackEvent\(\s*(['"])([^'"$\n]+)\2/g)) {
      if (!code(m.index) || metricEvents.includes(m[3])) continue
      const near = metricsComplete ? metricEvents.find((e) => e.toLowerCase() === m[3].toLowerCase() || lev(e, m[3]) <= 2) : undefined
      const id = `event-name:${rel}:${m[3]}#${occ('ev:' + rel + m[3])}`, line = lineOf(src, m.index)
      add({ id, sev: 'fail', msg: `${rel}:${line} trackEvent("${m[3]}") matches no metric${near ? ` (did you mean "${near}"?)` : ''}.`, fix: near ? 'edit' : 'manual' })
      if (near) { const replace = `${m[1]}.trackEvent(${m[2]}${near}${m[2]}`; fixes.push({ id, kind: 'edit', risk: 'low (event name only)', file: rel, fileSha, offset: m.index, find: m[0], replace, preview: `${rel}:${line}  "${m[3]}" -> "${near}"` }) }
    }
  }
  checked.push(`code scan (${scanned} files)`)
  if (expList.length && !sawInit) { add({ id: 'no-init-found', sev: 'warn', msg: 'No flagsmith.init({ environmentID, ... }) found in the scanned files; code checks were skipped.', fix: 'manual' }); incomplete('no init() found') }
  if (connected && storedNames && metricEvents.length && expList.length) {
    const missing = metricEvents.filter((e) => !storedNames.includes(e))
    if (missing.length) add({ id: 'metric-no-data', sev: 'info', msg: `Metric event(s) with no stored events yet: ${missing.join(', ')}. Normal before traffic; verify after a run.` })
  }

  const plan = { environment, environmentKey: c.env, apiUrl: base, repo: root, isProduction, productionEnvironments, fixes }
  const planHash = sha(plan)
  const failN = findings.filter((f) => f.sev === 'fail').length, warnN = findings.filter((f) => f.sev === 'warn').length
  const status = failN ? 'problems_found' : warnN || skipped.length ? 'incomplete' : 'clean'
  const result = { ...out, status, environment, isProduction, ...(isProduction ? { productionEnvironments } : {}), summary: { fail: failN, warn: warnN, fixable: fixes.length }, checked, ...(skipped.length ? { notChecked: skipped.slice(0, 12) } : {}), findings, planHash, fixes: fixes.map(({ id, kind, risk, preview }) => ({ id, kind, risk, preview })) }
  return { result, plan: { ...plan, planHash } }
}

if (isMain(import.meta.url)) {
  try {
    const r = diagnose({ env: arg('env'), project: arg('project'), apiUrl: arg('api-url'), repo: arg('repo', '.') })
    if (r.plan) {
      const outFile = safeWrite(resolve(arg('repo', '.')), 'plan.json', JSON.stringify(r.plan, null, 2))
      console.log(JSON.stringify({ ...r.result, planFile: relative(process.cwd(), outFile) }))
    } else console.log(JSON.stringify(r))
  } catch (e) { console.log(JSON.stringify({ tool: 'flagsmith-experiment-doctor', mutated: false, status: 'error', error: redact(e?.message ?? e) })); process.exitCode = 2 }
}
