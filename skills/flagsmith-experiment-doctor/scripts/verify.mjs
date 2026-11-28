#!/usr/bin/env node
// READ-ONLY. Re-runs the diagnosis (fresh, from the server and the repo) and reports which of the planned fixes are gone,
// plus a live evaluate check per experiment flag (what an SDK actually resolves for an identity).
// Usage: node verify.mjs --env <key> [--plan .flagsmith-doctor/plan.json] [--identity <id>] [--api-url <origin>] [--project <id>] [--repo .]
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { diagnose } from './diagnose.mjs'
import { api, cli, ctx, isMain, redact, SAFE_VALUE } from './lib.mjs'

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d }
function main() {
  const repo = resolve(arg('repo', '.'))
  const planFile = resolve(arg('plan', resolve(repo, '.flagsmith-doctor/plan.json')))
  // The plan file is only a cache of "what we meant to fix"; verification itself always re-derives the facts.
  const planned = existsSync(planFile) ? (JSON.parse(readFileSync(planFile, 'utf8')).fixes ?? []).map((f) => f.id) : []
  const r = diagnose({ env: arg('env'), project: arg('project'), apiUrl: arg('api-url'), repo })
  if (!r.result) return console.log(JSON.stringify(r))
  const nowIds = new Set(r.result.findings.map((f) => f.id))
  const resolved = planned.filter((id) => !nowIds.has(id)), unresolved = planned.filter((id) => nowIds.has(id))
  const remaining = r.result.findings.filter((f) => f.sev !== 'info').map((f) => ({ id: f.id, sev: f.sev, msg: f.msg }))
  // 'verified' only when nothing fails, nothing planned is left, AND every check could actually run.
  const status = r.result.status === 'clean' && !unresolved.length ? 'verified' : unresolved.length || r.result.summary.fail ? 'not_verified' : 'resolved_with_gaps'
  const out = { status, diagnosis: r.result.status, resolved, unresolved, remaining, ...(r.result.notChecked ? { notChecked: r.result.notChecked } : {}) }
  if (arg('identity')) {
    // Filter in JavaScript: never build jq source from server-supplied names, and keep the identity a plain word.
    if (!SAFE_VALUE.test(arg('identity'))) out.evaluate = { ok: false, error: 'identity must be a plain word (letters, digits, _ . - space)' }
    else {
      const c = ctx({ env: arg('env'), project: arg('project'), apiUrl: arg('api-url') })
      const names = new Set((api(c, `/api/v1/environments/${c.env}/experiments/`, '[(.results//.)[]|.feature.name]').out ?? []))
      const ev = cli(c, ['evaluate', '--identity', arg('identity'), '--json'])
      out.evaluate = ev.ok && ev.out?.flags && typeof ev.out.flags === 'object' ? Object.values(ev.out.flags).filter((x) => names.has(x?.name)).map((x) => ({ flag: x.name, enabled: x.enabled, value: x.value, reason: x.reason })) : { ok: false, error: redact(ev.error ?? 'unexpected evaluate output') }
    }
  }
  out.notProven = 'The server-side state and the code are fixed. Whether events now reach the warehouse is only proven by running the app (Flagscope Doctor "Stored" stage, or a synthetic run) and re-running this script afterwards.'
  console.log(JSON.stringify(out))
}
if (isMain(import.meta.url)) { try { main() } catch (e) { console.log(JSON.stringify({ status: 'error', error: redact(e?.message ?? e) })); process.exitCode = 2 } }
