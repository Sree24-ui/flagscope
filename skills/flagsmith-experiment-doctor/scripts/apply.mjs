#!/usr/bin/env node
// The ONLY script that changes anything. Dry-run by default.
// Usage: node apply.mjs --plan .flagsmith-doctor/plan.json [--only id1,id2] [--execute --approve <planHash>] [--allow-production] [--allow-dirty]
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { cli, ctx, sha } from './lib.mjs'

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d }
const flag = (n) => process.argv.includes(`--${n}`)
const planFile = resolve(arg('plan', '.flagsmith-doctor/plan.json'))
if (!existsSync(planFile)) { console.log(JSON.stringify({ status: 'error', error: 'plan file not found; run diagnose.mjs first' })); process.exit(2) }
const plan = JSON.parse(readFileSync(planFile, 'utf8'))
const { planHash, ...body } = plan
const only = arg('only') ? new Set(arg('only').split(',')) : null
const chosen = plan.fixes.filter((f) => !only || only.has(f.id))
const execute = flag('execute')
const audit = (e) => { const p = resolve(dirname(planFile), 'audit.jsonl'); mkdirSync(dirname(p), { recursive: true }); appendFileSync(p, JSON.stringify({ at: new Date().toISOString(), ...e }) + '\n') }
const done = (o, code = 0) => { console.log(JSON.stringify(o)); process.exit(code) }

if (sha(body) !== planHash) done({ status: 'refused', reason: 'plan file was modified after diagnose; re-run diagnose.mjs' }, 3)
if (!chosen.length) done({ status: 'nothing_to_do', requested: [...(only ?? [])] })

if (!execute) done({ status: 'dry_run', planHash, wouldApply: chosen.map((f) => ({ id: f.id, kind: f.kind, risk: f.risk, preview: f.preview })), next: `After the user explicitly approves: node apply.mjs --plan ${arg('plan', '.flagsmith-doctor/plan.json')} --execute --approve ${planHash}${only ? ` --only ${[...only].join(',')}` : ''}` })

// ---- safety gates (execute mode) ----
if (arg('approve') !== planHash) done({ status: 'refused', reason: 'missing or wrong --approve <planHash>. The hash proves the user approved exactly this plan.' }, 3)
if (plan.isProduction && !flag('allow-production')) done({ status: 'refused', reason: `environment "${plan.environment}" looks like production. Mutations are blocked. Only continue if the user names this production environment explicitly, then add --allow-production.` }, 3)
if (plan.isProduction) audit({ event: 'production_override', environment: plan.environment })

const results = []
const touched = new Set() // files this run already edited: not "dirty" from the user's point of view
for (const f of chosen) {
  try {
    if (f.kind === 'cli') {
      const c = ctx({ env: f.env, project: f.project })
      const r = cli(c, f.argv, { json: true })
      if (!r.ok) throw new Error(r.error)
      results.push({ id: f.id, status: 'applied', via: 'flagsmith cli' })
    } else if (f.kind === 'edit') {
      const file = resolve(plan.repo, f.file)
      if (!flag('allow-dirty') && !touched.has(file)) { try { const dirty = execFileSync('git', ['status', '--porcelain', '--', file], { cwd: plan.repo, encoding: 'utf8' }).trim(); if (dirty) throw new Error('file has uncommitted changes (use --allow-dirty to override)') } catch (e) { if (/uncommitted/.test(e.message)) throw e } }
      const src = readFileSync(file, 'utf8')
      const n = src.split(f.find).length - 1
      if (n !== f.count || n === 0) throw new Error(`expected ${f.count} occurrence(s) of the target text, found ${n}; file changed since diagnose`)
      writeFileSync(file, src.split(f.find).join(f.replace)); touched.add(file)
      results.push({ id: f.id, status: 'applied', via: 'edit', file: f.file })
    }
    audit({ event: 'applied', id: f.id, kind: f.kind, planHash })
  } catch (e) { results.push({ id: f.id, status: 'failed', error: String(e.message).slice(0, 200) }); audit({ event: 'failed', id: f.id, error: String(e.message).slice(0, 200) }) }
}
done({ status: results.every((r) => r.status === 'applied') ? 'applied' : 'partial', results, next: 'Run verify.mjs to prove the fixes took effect.' })
