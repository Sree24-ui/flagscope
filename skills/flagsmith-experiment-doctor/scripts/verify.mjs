#!/usr/bin/env node
// READ-ONLY. Re-runs the diagnosis and reports which findings from the plan are gone, plus a live
// evaluate check per experiment flag (what an SDK actually resolves for an identity).
// Usage: node verify.mjs --env <key> --plan .flagsmith-doctor/plan.json [--identity <id>] [--api-url ..] [--repo .]
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { diagnose } from './diagnose.mjs'
import { api, cli, ctx, SAFE_VALUE } from './lib.mjs'

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d }
const plan = JSON.parse(readFileSync(resolve(arg('plan', '.flagsmith-doctor/plan.json')), 'utf8'))
const r = diagnose({ env: arg('env'), project: arg('project'), apiUrl: arg('api-url'), repo: arg('repo', plan.repo) })
if (!r.result) { console.log(JSON.stringify(r)); process.exit(2) }
const before = new Set(plan.fixes.map((f) => f.id)), nowIds = new Set(r.result.findings.map((f) => f.id))
const resolved = [...before].filter((id) => !nowIds.has(id)), unresolved = [...before].filter((id) => nowIds.has(id))
const out = { status: unresolved.length ? 'not_verified' : 'verified', resolved, unresolved, remaining: r.result.findings.filter((f) => f.sev !== 'info').map((f) => ({ id: f.id, sev: f.sev, msg: f.msg })) }
if (arg('identity')) {
  // Filter in JavaScript: never build jq source from server-supplied names, and keep the identity a plain word.
  if (!SAFE_VALUE.test(arg('identity'))) out.evaluate = { ok: false, error: 'identity must be a plain word (letters, digits, _ . - space)' }
  else {
    const c = ctx({ env: arg('env'), project: arg('project'), apiUrl: arg('api-url') })
    const names = new Set(api(c, `/api/v1/environments/${c.env}/experiments/`, '[(.results//.)[]|.feature.name]').out ?? [])
    const ev = cli(c, ['evaluate', '--identity', arg('identity'), '--json'])
    out.evaluate = ev.ok && ev.out?.flags && typeof ev.out.flags === 'object' ? Object.values(ev.out.flags).filter((x) => names.has(x?.name)).map((x) => ({ flag: x.name, enabled: x.enabled, value: x.value, reason: x.reason })) : { ok: false, error: ev.error ?? 'unexpected evaluate output' }
  }
}
out.notProven = 'The server-side state and the code are fixed. Whether events now reach the warehouse is only proven by running the app (Flagscope Doctor "Stored" stage, or a synthetic run) and re-running this script afterwards.'
console.log(JSON.stringify(out))
