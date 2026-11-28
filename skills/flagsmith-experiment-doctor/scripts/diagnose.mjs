#!/usr/bin/env node
// READ-ONLY. Diagnoses Flagsmith experimentation instrumentation using the Flagsmith CLI + a static scan of the repo.
// Usage: node diagnose.mjs --env <sdk-env-key> [--project <id|name>] [--api-url <url>] [--repo .] [--out .flagsmith-doctor/plan.json]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { api, cli, ctx, lev, lineOf, objectLiteral, PROD_RE, SAFE_VALUE, sha, walk } from './lib.mjs'

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d }
export function diagnose({ env, project, apiUrl, repo = '.' }) {
  const c = ctx({ env, project, apiUrl })
  const out = { tool: 'flagsmith-experiment-doctor', mutated: false }

  // 0. Authentication (handled by the CLI; this skill never sees or stores a credential)
  const auth = cli(c, ['auth', 'status'], { json: false })
  if (!auth.ok) return { ...out, status: 'auth_required', error: auth.error, next: 'Ask the user to run `flagsmith login` (Cloud) or export FLAGSMITH_API_KEY[_<host>] with a Master API key for self-hosted, in their own shell. Never ask them to paste a key into chat.' }

  if (!c.env) return { ...out, status: 'context_required', next: 'Pass --env <SDK environment key> (or set FLAGSMITH_ENVIRONMENT).' }
  const envInfo = api(c, `/api/v1/environments/${c.env}/`, '{name,project}')
  if (!envInfo.ok || !envInfo.out?.name) {
    const raw = envInfo.ok ? cli(c, ['api', `/api/v1/environments/${c.env}/`], { json: false }) : envInfo
    const error = raw.error ?? 'empty response'
    // `flagsmith auth status` does not validate the key against the server, so credential problems surface here.
    return /key|token|credential|unauthor|401|403|login/i.test(error)
      ? { ...out, status: 'auth_required', error, next: 'Ask the user to run `flagsmith login` (Cloud) or export FLAGSMITH_API_KEY[_<host>] with a Master API key for self-hosted, in their own shell. Never ask them to paste a key into chat.' }
      : { ...out, status: 'context_error', error }
  }
  const environment = envInfo.out.name
  c.project = c.project ?? String(envInfo.out.project)

  // 1. Server facts, trimmed with --jq (a few hundred bytes instead of full API payloads)
  const exps = api(c, `/api/v1/environments/${c.env}/experiments/`, '[(.results//.)[]|select(.status=="running" or .status=="created" or .status=="paused")|{id,name,status,flag:.feature.name,fid:.feature.id,opts:[.feature.multivariate_options[]|{id,key,v:.string_value}]}]')
  const metrics = api(c, `/api/v1/environments/${c.env}/experiment-metrics/`, '[(.results//.)[]|{id,name,event:.definition.event}]')
  const wh = api(c, `/api/v1/environments/${c.env}/warehouse-connections/`, '[.[]|{id,type:.warehouse_type,status}]')
  if (!exps.ok || !metrics.ok || !wh.ok) return { ...out, status: 'context_error', error: [exps, metrics, wh].find((r) => !r.ok).error, hint: 'Is EXPERIMENTATION_ENABLED=true on a self-hosted API, and is the key a Master API key?' }
  const stored = wh.out[0] ? api(c, `/api/v1/environments/${c.env}/warehouse-connections/${wh.out[0].id}/events/`, '.events') : { ok: true, out: [] }
  const metricEvents = metrics.out.map((m) => m.event)
  const expFlags = exps.out.map((e) => e.flag)
  const findings = [], fixes = []
  const add = (f) => findings.push(f)

  // 2. Server-side checks
  if (!wh.out.length || wh.out[0].status !== 'connected') add({ id: 'warehouse', sev: 'fail', msg: 'No connected warehouse: experiment events have nowhere to be stored.', fix: 'manual: Environment settings -> Warehouse -> enable "Flagsmith database" (needs EXPERIMENTATION_ENABLED=true)' })
  for (const e of exps.out) {
    const vs = cli(c, ['feature', 'variant', 'list', e.flag, '--jq', '[.[]|{id,value,weight,key}]'])
    for (const o of (vs.ok && Array.isArray(vs.out) ? vs.out : []).filter((x) => !x.key && typeof x.value === 'string')) {
      if (!SAFE_VALUE.test(o.value) || !Number.isInteger(o.id) || !Number.isFinite(o.weight)) { add({ id: `variant-key:${e.flag}:${o.id}`, sev: 'fail', msg: `Variant of ${e.flag} has no name (key), and its value is not a plain word, so no automatic fix is offered.`, fix: 'manual: set the variant key in the Flagsmith UI' }); continue }
      const key = o.value.toLowerCase().replace(/[^a-z0-9_-]+/g, '_')
      const id = `variant-key:${e.flag}:${o.id}`
      add({ id, sev: 'fail', msg: `Variant "${o.value}" of ${e.flag} has no name (key). Its exposures are stored with an empty value.`, fix: 'cli' })
      // `feature variant update --key` sends PATCH, which returns HTTP 500 on Flagsmith 2.295.x (upstream bug). The same
      // official CLI's `api` command can PUT the full option instead; weight is sent unchanged so the split is not touched.
      const argv = ['api', `api/v1/projects/${c.project}/features/${e.fid}/mv-options/${o.id}/`, '-X', 'PUT', '-F', `feature=${e.fid}`, '-f', 'type=unicode', '-f', `string_value=${o.value}`, '-f', `key=${key}`, '-F', `default_percentage_allocation=${o.weight}`]
      // -f sends a raw string: a server-supplied value such as "@/etc/passwd" can never be read as a file (-F would).
      fixes.push({ id, kind: 'cli', risk: 'low (names the variant; served value and traffic weight unchanged)', argv, preview: `flagsmith ${argv.join(' ')}`, project: c.project, env: c.env })
    }
  }
  if (!exps.out.length) add({ id: 'no-experiment', sev: 'info', msg: 'No created/running/paused experiment in this environment.' })

  // 3. Static scan of the repo (read-only)
  const root = resolve(repo)
  const files = walk(root)
  const base = (c.apiUrl ?? '').replace(/\/+$/, '')
  const flagRe = expFlags.length ? new RegExp(`\\b(\\w+)\\.getValue\\(\\s*(['"])(${expFlags.map((f) => f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\2\\s*\\)`, 'g') : null
  let sawInit = false
  for (const f of files) {
    const src = readFileSync(f, 'utf8'), rel = relative(root, f)
    for (const m of src.matchAll(/\b(\w+)\.init\(/g)) {
      const lit = objectLiteral(src, m.index); if (!lit || !/environmentID|environmentId/.test(lit.text)) continue
      sawInit = true
      const hasEnable = /enableEvents\s*:\s*true/.test(lit.text)
      const url = lit.text.match(/eventsApiUrl\s*:\s*(['"`])([^'"`]+)\1/)
      const line = lineOf(src, m.index)
      if (exps.out.length && !hasEnable) add({ id: `events-disabled:${rel}`, sev: 'fail', msg: `${rel}:${line} init() has no enableEvents: true; the running experiment records nothing.`, fix: 'manual: add `enableEvents: true` and eventProcessorConfig.eventsApiUrl to init()' })
      if (hasEnable && base && !/flagsmith\.com/.test(base)) {
        const want = `${base}/api/`
        if (!url && !/eventProcessorConfig/.test(lit.text)) {
          const id = `events-url:${rel}:${line}`
          add({ id, sev: 'fail', msg: `${rel}:${line} events go to Flagsmith Cloud by default; this is a self-hosted setup (${base}).`, fix: 'edit' })
          fixes.push({ id, kind: 'edit', risk: 'low (config only)', file: rel, find: lit.text.match(/enableEvents\s*:\s*true/)[0], replace: `enableEvents: true, eventProcessorConfig: { eventsApiUrl: '${want}' }`, preview: `${rel}:${line}  enableEvents: true  ->  + eventProcessorConfig.eventsApiUrl '${want}'` })
        } else if (url && url[2] !== want && (new URL(url[2]).origin === new URL(base).origin || /events\.api\.flagsmith\.com/.test(url[2]))) {
          const id = `events-url:${rel}:${line}`
          add({ id, sev: 'fail', msg: `${rel}:${line} eventsApiUrl "${url[2]}" is not where this server receives events ("${want}").`, fix: 'edit' })
          fixes.push({ id, kind: 'edit', risk: 'low (config only)', file: rel, find: url[0], replace: url[0].replace(url[2], want), preview: `${rel}:${line}  eventsApiUrl "${url[2]}" -> "${want}"` })
        }
      }
    }
    if (flagRe) for (const m of src.matchAll(flagRe)) {
      const id = `getvalue:${rel}:${lineOf(src, m.index)}`
      add({ id, sev: 'fail', msg: `${rel}:${lineOf(src, m.index)} reads experiment flag "${m[3]}" with getValue(); this never records an exposure.`, fix: 'edit' })
      fixes.push({ id, kind: 'edit', risk: 'low (same value, now records the exposure)', file: rel, find: m[0], replace: `${m[1]}.getExperimentFlag(${m[2]}${m[3]}${m[2]})?.value`, preview: `${rel}:${lineOf(src, m.index)}  ${m[0]}  ->  ${m[1]}.getExperimentFlag(${m[2]}${m[3]}${m[2]})?.value` })
    }
    if (metricEvents.length) for (const m of src.matchAll(/\b(\w+)\.trackEvent\(\s*(['"])([^'"$]+)\2/g)) {
      if (metricEvents.includes(m[3])) continue
      const near = metricEvents.find((e) => e.toLowerCase() === m[3].toLowerCase() || lev(e, m[3]) <= 2)
      const id = `event-name:${rel}:${lineOf(src, m.index)}`
      add({ id, sev: 'fail', msg: `${rel}:${lineOf(src, m.index)} trackEvent("${m[3]}") matches no metric${near ? ` (did you mean "${near}"?)` : ''}.`, fix: near ? 'edit' : 'manual' })
      if (near) fixes.push({ id, kind: 'edit', risk: 'low (event name only)', file: rel, find: m[0], replace: m[0].replace(m[3], near), preview: `${rel}:${lineOf(src, m.index)}  "${m[3]}" -> "${near}"` })
    }
  }
  // find each edit exactly as it occurs in its file, so apply can refuse if the file changed
  for (const fx of fixes.filter((x) => x.kind === 'edit')) fx.count = readFileSync(resolve(root, fx.file), 'utf8').split(fx.find).length - 1
  if (exps.out.length && !sawInit) add({ id: 'no-init-found', sev: 'warn', msg: 'No flagsmith.init({ environmentID }) found in the scanned files; code checks were skipped.' })
  const uncheckedStored = metricEvents.filter((e) => !stored.out.includes(e))
  if (wh.out[0]?.status === 'connected' && uncheckedStored.length && exps.out.length) add({ id: 'metric-no-data', sev: 'info', msg: `Metric event(s) with no stored events yet: ${uncheckedStored.join(', ')}. Normal before traffic; verify after a run.` })

  const plan = { environment, repo: root, isProduction: PROD_RE.test(environment), fixes }
  const planHash = sha(plan)
  const result = { ...out, status: findings.some((f) => f.sev === 'fail') ? 'problems_found' : 'clean', environment, isProduction: plan.isProduction, summary: { fail: findings.filter((f) => f.sev === 'fail').length, warn: findings.filter((f) => f.sev === 'warn').length, fixable: fixes.length }, findings, planHash, fixes: fixes.map(({ id, kind, risk, preview }) => ({ id, kind, risk, preview })) }
  return { result, plan: { ...plan, planHash } }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const r = diagnose({ env: arg('env'), project: arg('project'), apiUrl: arg('api-url'), repo: arg('repo', '.') })
  if (r.plan) {
    const outFile = resolve(arg('out', '.flagsmith-doctor/plan.json'))
    mkdirSync(dirname(outFile), { recursive: true })
    writeFileSync(outFile, JSON.stringify(r.plan, null, 2))
    console.log(JSON.stringify({ ...r.result, planFile: relative(process.cwd(), outFile) }))
  } else console.log(JSON.stringify(r))
}
