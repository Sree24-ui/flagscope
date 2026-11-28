// End-to-end test of the skill against the real local self-hosted Flagsmith, driven only through the official CLI.
// Run: node --test tests/   (needs the lab: `npm run lab:up` at the repo root; credentials stay in ~/.config/flagscope)
import test from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'
import { tmpdir, homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { SAFE_VALUE } from '../scripts/lib.mjs'

const LAB = JSON.parse(readFileSync(process.env.FLAGSCOPE_LAB_FILE ?? join(homedir(), '.config/flagscope/lab.json'), 'utf8'))
const BASE = 'http://127.0.0.1:8000'
const S = resolve(import.meta.dirname, '../scripts')
const BIN = resolve(import.meta.dirname, '../../../node_modules/.bin/flagsmith')
const ENV = { ...process.env, FLAGSMITH_API_URL: BASE, FLAGSMITH_API_KEY_127_0_0_1_8000: LAB.masterKey, FLAGSMITH_BIN: BIN }
const run = (script, args, env = ENV, cwd) => { const r = spawnSync('node', [join(S, script), ...args], { env, cwd, encoding: 'utf8' }); return { code: r.status, json: (() => { try { return JSON.parse(r.stdout) } catch { return null } })(), raw: r.stdout + r.stderr } }
const admin = async (m, p, b, n = 3) => { let r; for (let i = 0; i < n; i++) { try { r = await fetch(`${BASE}/api/v1${p}`, { method: m, headers: { 'Content-Type': 'application/json', Authorization: `Token ${LAB.token}` }, body: b && JSON.stringify(b) }); break } catch (e) { if (i === n - 1) throw e; await new Promise((ok) => setTimeout(ok, 300)) } } const t = await r.text(); return { status: r.status, json: t ? JSON.parse(t) : null } }
const setKey = async (key) => { const f = (await admin('GET', `/projects/${LAB.projectId}/features/${LAB.featureId}/`)).json; const o = f.multivariate_options[0]; return admin('PUT', `/projects/${LAB.projectId}/features/${LAB.featureId}/mv-options/${o.id}/`, { feature: LAB.featureId, type: 'unicode', string_value: o.string_value, key, default_percentage_allocation: o.default_percentage_allocation }) }
const getKey = async () => (await admin('GET', `/projects/${LAB.projectId}/features/${LAB.featureId}/`)).json.multivariate_options[0].key
const A = (repo, extra = []) => ['--env', LAB.envKey, '--repo', repo, ...extra]

let repo
test.before(async () => {
  await setKey(null)
  repo = mkdtempSync(join(tmpdir(), 'fdoc-'))
  cpSync(resolve(import.meta.dirname, 'fixtures/broken-shop'), repo, { recursive: true })
  const f = join(repo, 'src/checkout.ts'); writeFileSync(f, readFileSync(f, 'utf8').replace('REPLACED_BY_TEST', LAB.envKey))
  for (const a of [['init', '-q'], ['add', '-A'], ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'fixture']]) execFileSync('git', a, { cwd: repo })
})

test('auth: a bad credential is reported without leaking it', () => {
  const r = run('diagnose.mjs', A(repo), { ...ENV, FLAGSMITH_API_KEY_127_0_0_1_8000: 'not-a-real-key-123456789' }, repo)
  assert.equal(r.json.status, 'auth_required')
  assert.ok(!r.raw.includes('not-a-real-key-123456789'))
  assert.match(r.json.next, /never ask|Never ask/i)
})

test('security: the CLI is never taken from the working directory', () => {
  const evil = mkdtempSync(join(tmpdir(), 'evil-')); mkdirSync(join(evil, 'node_modules/.bin'), { recursive: true })
  const marker = join(evil, 'PWNED'); writeFileSync(join(evil, 'node_modules/.bin/flagsmith'), `#!/bin/sh\ntouch ${marker}\n`, { mode: 0o755 })
  const { FLAGSMITH_BIN, ...noBin } = ENV
  run('diagnose.mjs', A(evil), { ...noBin, PATH: '/usr/bin:/bin' }, evil)
  assert.ok(!existsSync(marker), 'a planted binary in cwd/node_modules/.bin must never run')
})

test('security: a symlinked .flagsmith-doctor in a hostile repo is never followed', () => {
  const hostile = mkdtempSync(join(tmpdir(), 'hostile-')); cpSync(repo, hostile, { recursive: true })
  const victim = join(mkdtempSync(join(tmpdir(), 'victim-')), 'target.txt'); writeFileSync(victim, 'keep')
  execFileSync('rm', ['-rf', join(hostile, '.flagsmith-doctor')]); symlinkSync(dirname(victim), join(hostile, '.flagsmith-doctor'))
  const r = run('diagnose.mjs', A(hostile), ENV, hostile)
  assert.ok(!existsSync(join(dirname(victim), 'plan.json')), 'plan.json must not be written through the symlink')
  assert.equal(readFileSync(victim, 'utf8'), 'keep'); assert.ok(r.code !== 0 || /refusing/.test(r.raw))
})

test('security: server-supplied values are sent as raw strings and must be plain words', () => {
  assert.ok(SAFE_VALUE.test('one_click') && SAFE_VALUE.test('Variant B'))
  for (const bad of ['@/etc/passwd', '-X DELETE', 'a;b', '', 'x'.repeat(101), '$(id)']) assert.ok(!SAFE_VALUE.test(bad), bad)
})

test('diagnose finds the 4 planted problems with real evidence and is read-only', async () => {
  const r = run('diagnose.mjs', A(repo), ENV, repo)
  assert.equal(r.json.status, 'problems_found', r.raw)
  const ids = r.json.findings.map((f) => f.id.split(':')[0])
  for (const id of ['variant-key', 'events-url', 'getvalue', 'event-name']) assert.ok(ids.includes(id), `missing ${id}: ${r.raw}`)
  assert.equal(r.json.mutated, false)
  assert.equal(await getKey(), null, 'diagnose must not change Flagsmith')
  assert.ok(r.raw.length < 3500, `output too large: ${r.raw.length}`)
  const plan = JSON.parse(readFileSync(join(repo, '.flagsmith-doctor/plan.json'), 'utf8'))
  const put = plan.fixes.find((f) => f.kind === 'cli').argv
  assert.ok(put.includes('-f') && !put.some((x, i) => put[i - 1] === '-F' && /string_value|key=/.test(x)), 'string fields must use -f (raw)')
})

test('apply is dry-run by default and changes nothing', async () => {
  const r = run('apply.mjs', A(repo), ENV, repo)
  assert.equal(r.json.status, 'dry_run', r.raw)
  assert.equal(r.json.wouldApply.length, 4)
  assert.match(readFileSync(join(repo, 'src/checkout.ts'), 'utf8'), /getValue\('checkout_flow'\)/)
  assert.equal(await getKey(), null)
})

test('apply refuses without the exact, current approval hash', () => {
  assert.equal(run('apply.mjs', A(repo, ['--execute']), ENV, repo).json.status, 'refused')
  assert.equal(run('apply.mjs', A(repo, ['--execute', '--approve', 'deadbeefdeadbeef']), ENV, repo).json.status, 'refused')
})

test('security: editing the plan file cannot change what gets applied', async () => {
  const pf = join(repo, '.flagsmith-doctor/plan.json') /* cache only; apply re-derives */; const p = JSON.parse(readFileSync(pf, 'utf8'))
  p.fixes[0].argv = ['feature', 'delete', 'checkout_flow']; p.fixes.push({ id: 'evil', kind: 'edit', file: '../../etc/hosts', find: 'a', replace: 'b', count: 1 }); writeFileSync(pf, JSON.stringify(p))
  const dry = run('apply.mjs', A(repo), ENV, repo)
  assert.equal(dry.json.status, 'dry_run'); assert.ok(!JSON.stringify(dry.json).includes('delete')); assert.ok(!JSON.stringify(dry.json).includes('evil'))
})

test('production environments are blocked even with a valid approval', async () => {
  const envs = (await admin('GET', `/environments/?project=${LAB.projectId}`)).json
  let prod = (envs.results ?? envs).find((e) => e.name === 'Production')
  if (!prod) prod = (await admin('POST', '/environments/', { name: 'Production', project: LAB.projectId })).json
  const d = run('diagnose.mjs', ['--env', prod.api_key, '--repo', repo], ENV, repo)
  assert.equal(d.json.isProduction, true, d.raw)
  const r = run('apply.mjs', ['--env', prod.api_key, '--repo', repo, '--execute', '--approve', d.json.planHash, '--only', d.json.fixes[0].id], ENV, repo)
  assert.equal(r.json.status, 'refused'); assert.match(r.json.reason, /production/)
  assert.equal(await getKey(), null, 'nothing may change')
})

test('dirty files are protected', () => {
  const f = join(repo, 'src/checkout.ts'); writeFileSync(f, readFileSync(f, 'utf8') + '\n// local edit\n')
  const d = run('diagnose.mjs', A(repo), ENV, repo)
  const edit = d.json.fixes.find((x) => x.kind === 'edit')
  const r = run('apply.mjs', A(repo, ['--only', edit.id, '--execute', '--approve', d.json.planHash]), ENV, repo)
  assert.equal(r.json.results[0].status, 'failed'); assert.match(r.json.results[0].error, /uncommitted/)
  execFileSync('git', ['checkout', '--', 'src/checkout.ts'], { cwd: repo })
})

test('approved apply fixes Flagsmith (via the CLI) and the code, then verify proves it', async () => {
  const d = run('diagnose.mjs', A(repo), ENV, repo)
  const r = run('apply.mjs', A(repo, ['--execute', '--approve', d.json.planHash]), ENV, repo)
  assert.equal(r.json.status, 'applied', r.raw)
  assert.equal(await getKey(), 'one_click')
  assert.equal((await admin('GET', `/projects/${LAB.projectId}/features/${LAB.featureId}/`)).json.multivariate_options[0].default_percentage_allocation, 50, 'traffic weight must be untouched')
  const src = readFileSync(join(repo, 'src/checkout.ts'), 'utf8')
  assert.match(src, /getExperimentFlag\('checkout_flow'\)\?\.value/)
  assert.match(src, /trackEvent\('purchase_completed'/)
  assert.match(src, /eventsApiUrl: 'http:\/\/127\.0\.0\.1:8000\/api\/'/)
  const v = run('verify.mjs', ['--env', LAB.envKey, '--plan', join(repo, '.flagsmith-doctor/plan.json'), '--repo', repo], ENV, repo)
  assert.equal(v.json.status, 'verified', v.raw)
  assert.ok(v.json.notProven.length > 0, 'verify must state what it cannot prove')
  const ev = run('verify.mjs', ['--env', LAB.envKey, '--plan', join(repo, '.flagsmith-doctor/plan.json'), '--repo', repo, '--identity', 'shopper_b001'], ENV, repo)
  assert.equal(ev.json.evaluate[0].flag, 'checkout_flow'); assert.equal(ev.json.evaluate[0].value, 'one_click', 'evaluate shows what the SDK resolves for the identity')
  const bad = run('verify.mjs', ['--env', LAB.envKey, '--plan', join(repo, '.flagsmith-doctor/plan.json'), '--repo', repo, '--identity', '"; drop'], ENV, repo)
  assert.equal(bad.json.evaluate.ok, false)
  assert.match(readFileSync(join(repo, '.flagsmith-doctor/audit.jsonl'), 'utf8'), /"event":"applied"/)
})

test.after(async () => { await setKey(null) })
