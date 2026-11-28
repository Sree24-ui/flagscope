#!/usr/bin/env node
// The ONLY script that changes anything. Dry-run by default.
// Usage: node apply.mjs --env <sdk-key> [--api-url <origin>] [--project <id>] [--repo .] [--only id1,id2]
//        [--execute --approve <approvalHash>] [--confirm-tty] [--allow-production] [--allow-dirty]
//
// Approval is bound to the CURRENT state and to the exact set of fixes: the plan is re-derived by diagnose at apply time
// from the live server and the repo, and --approve must equal the hash of {that plan, the chosen fix ids}. A plan file on
// disk is never trusted. LIMIT (honest): a hash cannot authenticate a human to a script an agent controls. It stops accidents,
// stale approvals and tampering. For a real human gate add --confirm-tty: the script then asks on the controlling terminal
// (/dev/tty), which a non-interactive agent cannot answer; run that command yourself in your own terminal.
import { existsSync, lstatSync, realpathSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { relative, resolve } from 'node:path'
import { diagnose } from './diagnose.mjs'
import { atomicWrite, cli, ctx, isMain, lastAuditLine, promptTty, readUtf8Strict, redact, safeWrite, sha, sha256 } from './lib.mjs'

const argv = process.argv
const arg = (n, d) => { const i = argv.indexOf(`--${n}`); return i > -1 ? argv[i + 1] : d }
const flag = (n) => argv.includes(`--${n}`)
const done = (o, code = 0) => { console.log(JSON.stringify(o)); process.exitCode = code }
const shq = (s) => (/^[A-Za-z0-9_./:=@%+-]+$/.test(s) ? s : `'${String(s).replace(/'/g, `'\\''`)}'`)
const CLI_PATH = /^api\/v1\/projects\/\d+\/features\/\d+\/mv-options\/\d+\/$/

function main() {
  const repoArg = resolve(arg('repo', '.'))
  const fresh = diagnose({ env: arg('env'), project: arg('project'), apiUrl: arg('api-url'), repo: repoArg })
  if (!fresh.plan) return done({ status: 'error', ...fresh }, 2)
  const { plan } = fresh, planHash = plan.planHash
  const incompleteDiagnosis = fresh.result.status === 'incomplete'

  if (flag('only') && !(arg('only') ?? '').trim()) return done({ status: 'error', error: '--only needs a comma-separated list of fix ids', validIds: plan.fixes.map((f) => f.id) }, 2)
  const only = flag('only') ? new Set(arg('only').split(',').map((s) => s.trim()).filter(Boolean)) : null
  if (only) { const unknown = [...only].filter((id) => !plan.fixes.some((f) => f.id === id)); if (unknown.length) return done({ status: 'error', error: `unknown fix id(s): ${unknown.join(', ')}`, validIds: plan.fixes.map((f) => f.id) }, 2) }
  const chosen = plan.fixes.filter((f) => !only || only.has(f.id))
  if (!chosen.length) return done({ status: 'nothing_to_do', planHash })
  const approvalHash = sha({ planHash, ids: chosen.map((f) => f.id).sort() })
  const repoReal = realpathSync(plan.repo)

  if (!flag('execute')) {
    const next = ['node', 'apply.mjs', '--env', plan.environmentKey, ...(plan.apiUrl ? ['--api-url', plan.apiUrl] : []), ...(arg('project') ? ['--project', arg('project')] : []), '--repo', arg('repo', '.'), '--execute', '--approve', approvalHash, ...(only ? ['--only', [...only].join(',')] : []), ...(flag('allow-dirty') ? ['--allow-dirty'] : [])]
    return done({ status: 'dry_run', environment: plan.environment, isProduction: plan.isProduction, ...(plan.isProduction ? { productionEnvironments: plan.productionEnvironments } : {}), approvalHash, ...(incompleteDiagnosis ? { warning: 'the diagnosis is incomplete (see diagnose notChecked); only the listed fixes are proposed' } : {}), wouldApply: chosen.map((f) => ({ id: f.id, kind: f.kind, risk: f.risk, preview: f.preview })), next: next.map(shq).join(' '), nextArgs: next })
  }

  // ---- safety gates (execute mode) ----
  if (arg('approve') !== approvalHash) return done({ status: 'refused', reason: 'missing or stale --approve. Approval is bound to the plan derived from the current server and repo state AND to the chosen fix ids. Run the dry-run again and ask the user again.' }, 3)
  if (plan.isProduction && !flag('allow-production')) return done({ status: 'refused', reason: `this project has a production environment (${plan.productionEnvironments.join(', ')}); the change would apply to it. Mutations are blocked. Continue only if the user names the production environment explicitly, then add --allow-production.` }, 3)
  if (flag('confirm-tty')) {
    const want = `APPLY ${approvalHash.slice(0, 6)}`
    const typed = promptTty(`\nflagsmith-experiment-doctor: apply ${chosen.length} change(s) to "${plan.environment}"?\n${chosen.map((f) => '  - ' + f.preview.slice(0, 110)).join('\n')}\nType "${want}" to continue: `)
    if (typed === null) return done({ status: 'refused', reason: '--confirm-tty needs a terminal; run this command yourself in your own terminal (it cannot be answered by an agent).' }, 3)
    if (typed !== want) return done({ status: 'refused', reason: 'confirmation text did not match' }, 3)
  }

  const results = []
  const touched = new Set()
  let auditBroken = false
  const audit = (e) => {
    const prev = sha(lastAuditLine(repoReal))
    safeWrite(repoReal, 'audit.jsonl', JSON.stringify({ at: new Date().toISOString(), environment: plan.environment, approvalHash, prev, ...e }) + '\n', { append: true })
  }
  const intent = (f, detail) => { try { audit({ event: 'intent', id: f.id, kind: f.kind, ...detail }); return true } catch (e) { auditBroken = true; results.push({ id: f.id, status: 'not_attempted', error: `audit log not writable (${redact(e.message)}); refusing to change anything unrecorded` }); return false } }
  const finish = (f, r, extra = {}) => { results.push(r); try { audit({ event: r.status, id: f.id, ...extra }) } catch (e) { r.auditWarning = `applied, but the audit record could not be written: ${redact(e.message)}` } }
  if (plan.isProduction) { try { audit({ event: 'production_override' }) } catch (e) { return done({ status: 'refused', reason: `audit log not writable (${redact(e.message)})` }, 3) } }

  for (const f of chosen) {
    if (auditBroken) { results.push({ id: f.id, status: 'not_attempted', error: 'stopped after an audit failure' }); continue }
    try {
      if (f.kind === 'cli') {
        const a = f.argv
        if (!(a[0] === 'api' && CLI_PATH.test(a[1]) && a[2] === '-X' && a[3] === 'PUT' && a.slice(4).every((x, i) => (i % 2 === 0 ? x === '-F' || x === '-f' : !x.startsWith('@') && !/^[A-Za-z_]+=@/.test(x))))) throw new Error('CLI command is outside the allowlist')
        if (!intent(f, { argv: a })) continue
        const r = cli(ctx({ env: f.env, project: f.project, apiUrl: plan.apiUrl }), a, { json: true })
        if (!r.ok) throw new Error(r.error)
        finish(f, { id: f.id, status: 'applied', via: 'flagsmith cli' })
      } else if (f.kind === 'edit') {
        const file = resolve(repoReal, f.file), rel = relative(repoReal, file)
        if (rel.startsWith('..') || !existsSync(file) || lstatSync(file).isSymbolicLink() || relative(repoReal, realpathSync(file)).startsWith('..')) throw new Error('edit target is outside the repository, missing, or a symlink')
        if (touched.has(file)) continue // this file's fixes were applied together, as one atomic write
        const rd = readUtf8Strict(file)
        if (!rd) throw new Error('file is not valid UTF-8; left untouched')
        if (sha256(rd.buf) !== f.fileSha) throw new Error('file changed since the plan was made')
        if (!flag('allow-dirty')) {
          // fail closed: the file must be tracked by git and unmodified, so every change can be reviewed and reverted
          let tracked = false, dirty = true
          try { execFileSync('git', ['ls-files', '--error-unmatch', '--', file], { cwd: repoReal, stdio: 'ignore' }); tracked = true; dirty = !!execFileSync('git', ['status', '--porcelain', '--', file], { cwd: repoReal, encoding: 'utf8' }).trim() } catch { /* not tracked or git unavailable */ }
          if (!tracked) throw new Error('file is not tracked by git (or git is unavailable), so the change could not be reverted; use --allow-dirty to override')
          if (dirty) throw new Error('file has uncommitted changes (use --allow-dirty to override)')
        }
        // all fixes of this file apply from the highest offset down, each checked against the exact text at its offset
        const sameFile = chosen.filter((x) => x.kind === 'edit' && x.file === f.file).sort((a, b) => b.offset - a.offset)
        let text = rd.text
        for (const e of sameFile) { if (text.slice(e.offset, e.offset + e.find.length) !== e.find) throw new Error(`text at offset ${e.offset} is not what was approved`) }
        for (const e of sameFile) if (!intent(e, { file: e.file, offset: e.offset, find: e.find, replace: e.replace })) throw new Error('audit log not writable')
        for (const e of sameFile) text = text.slice(0, e.offset) + e.replace + text.slice(e.offset + e.find.length)
        atomicWrite(file, text); touched.add(file)
        for (const e of sameFile) finish(e, { id: e.id, status: 'applied', via: 'edit', file: e.file })
      }
    } catch (e) { const r = { id: f.id, status: 'failed', error: redact(e.message) }; results.push(r); try { audit({ event: 'failed', id: f.id, error: r.error }) } catch { /* best effort */ } }
  }
  const ok = results.every((r) => r.status === 'applied')
  done({ status: ok ? 'applied' : results.some((r) => r.status === 'applied') ? 'partial' : 'failed', results, next: 'Run verify.mjs to prove the fixes took effect. On "partial", report exactly which ids were applied; do not retry without asking the user.' }, ok ? 0 : 1)
}

if (isMain(import.meta.url)) {
  try { main() } catch (e) { done({ status: 'error', error: redact(e?.message ?? e) }, 2) }
}
