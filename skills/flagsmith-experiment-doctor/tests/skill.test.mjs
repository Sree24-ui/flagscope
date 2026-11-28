// End-to-end test of the skill against the real local self-hosted Flagsmith, driven only through the official CLI.
// Run: node --test tests/   (needs the lab: `npm run lab:up` at the repo root; credentials stay in ~/.config/flagscope)
import test from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'
import { tmpdir, homedir } from 'node:os'
import { join, resolve } from 'node:path'

const LAB = JSON.parse(readFileSync(process.env.FLAGSCOPE_LAB_FILE ?? join(homedir(), '.config/flagscope/lab.json'), 'utf8'))
const BASE = 'http://127.0.0.1:8000'
const S = resolve(import.meta.dirname, '../scripts')
const ENV = { ...process.env, FLAGSMITH_API_URL: BASE, FLAGSMITH_API_KEY_127_0_0_1_8000: LAB.masterKey, FLAGSMITH_BIN: resolve(import.meta.dirname, '../../../node_modules/.bin/flagsmith') }
const run = (script, args, env = ENV, cwd) => { const r = spawnSync('node', [join(S, script), ...args], { env, cwd, encoding: 'utf8' }); return { code: r.status, json: (() => { try { return JSON.parse(r.stdout) } catch { return null } })(), raw: r.stdout + r.stderr } }
const admin = async (m, p, b, n = 3) => { let r; for (let i = 0; i < n; i++) { try { r = await fetch(`${BASE}/api/v1${p}`, { method: m, headers: { 'Content-Type': 'application/json', Authorization: `Token ${LAB.token}` }, body: b && JSON.stringify(b) }); break } catch (e) { if (i === n - 1) throw e; await new Promise((ok) => setTimeout(ok, 300)) } } const t = await r.text(); return { status: r.status, json: t ? JSON.parse(t) : null } }
const setKey = async (key) => { const f = (await admin('GET', `/projects/${LAB.projectId}/features/${LAB.featureId}/`)).json; const o = f.multivariate_options[0]; return admin('PUT', `/projects/${LAB.projectId}/features/${LAB.featureId}/mv-options/${o.id}/`, { feature: LAB.featureId, type: 'unicode', string_value: o.string_value, key, default_percentage_allocation: o.default_percentage_allocation }) }
const getKey = async () => (await admin('GET', `/projects/${LAB.projectId}/features/${LAB.featureId}/`)).json.multivariate_options[0].key

let repo, planFile
test.before(async () => {
  await setKey(null)
  repo = mkdtempSync(join(tmpdir(), 'fdoc-'))
  cpSync(resolve(import.meta.dirname, 'fixtures/broken-shop'), repo, { recursive: true })
  const f = join(repo, 'src/checkout.ts'); writeFileSync(f, readFileSync(f, 'utf8').replace('REPLACED_BY_TEST', LAB.envKey))
  for (const a of [['init', '-q'], ['add', '-A'], ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'fixture']]) execFileSync('git', a, { cwd: repo })
  planFile = join(repo, '.flagsmith-doctor/plan.json')
})

test('auth: a bad credential is reported without leaking it', () => {
  const r = run('diagnose.mjs', ['--env', LAB.envKey, '--repo', repo], { ...ENV, FLAGSMITH_API_KEY_127_0_0_1_8000: 'not-a-real-key-123456789' }, repo)
  assert.equal(r.json.status, 'auth_required')
  assert.ok(!r.raw.includes('not-a-real-key-123456789'))
  assert.match(r.json.next, /never ask|Never ask/i)
})

test('diagnose finds the 4 planted problems with real evidence and is read-only', async () => {
  const r = run('diagnose.mjs', ['--env', LAB.envKey, '--repo', repo, '--out', planFile], ENV, repo)
  assert.equal(r.json.status, 'problems_found', r.raw)
  const ids = r.json.findings.map((f) => f.id.split(':')[0])
  for (const id of ['variant-key', 'events-url', 'getvalue', 'event-name']) assert.ok(ids.includes(id), `missing ${id}: ${r.raw}`)
  assert.equal(r.json.mutated, false)
  assert.equal(await getKey(), null, 'diagnose must not change Flagsmith')
  assert.ok(r.raw.length < 3500, `output too large: ${r.raw.length}`)
})

test('apply is dry-run by default and changes nothing', async () => {
  const r = run('apply.mjs', ['--plan', planFile], ENV, repo)
  assert.equal(r.json.status, 'dry_run')
  assert.equal(r.json.wouldApply.length, 4)
  assert.match(readFileSync(join(repo, 'src/checkout.ts'), 'utf8'), /getValue\('checkout_flow'\)/)
  assert.equal(await getKey(), null)
})

test('apply refuses without the exact approval hash, and when the plan was tampered with', () => {
  assert.equal(run('apply.mjs', ['--plan', planFile, '--execute'], ENV, repo).json.status, 'refused')
  assert.equal(run('apply.mjs', ['--plan', planFile, '--execute', '--approve', 'deadbeefdeadbeef'], ENV, repo).json.status, 'refused')
  const p = JSON.parse(readFileSync(planFile, 'utf8')); p.fixes[0].argv = ['feature', 'delete', 'checkout_flow']
  const tampered = join(repo, '.flagsmith-doctor/tampered.json'); writeFileSync(tampered, JSON.stringify(p))
  const r = run('apply.mjs', ['--plan', tampered, '--execute', '--approve', p.planHash], ENV, repo)
  assert.equal(r.json.status, 'refused'); assert.match(r.json.reason, /modified/)
})

test('production environments are blocked even with a valid approval', () => {
  const p = JSON.parse(readFileSync(planFile, 'utf8')); const { planHash, ...body } = p
  body.isProduction = true; body.environment = 'Production'
  const crypto = await_import_sha(body)
  const f = join(repo, '.flagsmith-doctor/prod.json'); writeFileSync(f, JSON.stringify({ ...body, planHash: crypto }))
  const r = run('apply.mjs', ['--plan', f, '--execute', '--approve', crypto], ENV, repo)
  assert.equal(r.json.status, 'refused'); assert.match(r.json.reason, /production/)
})
function await_import_sha(o) { return execFileSync('node', ['-e', `import('${S}/lib.mjs').then(m=>console.log(m.sha(JSON.parse(process.argv[1]))))`, JSON.stringify(o)], { encoding: 'utf8' }).trim() }

test('dirty files are protected', () => {
  const f = join(repo, 'src/checkout.ts'); const orig = readFileSync(f, 'utf8'); writeFileSync(f, orig + '\n// local edit\n')
  const p = JSON.parse(readFileSync(planFile, 'utf8'))
  const r = run('apply.mjs', ['--plan', planFile, '--only', p.fixes.find((x) => x.kind === 'edit').id, '--execute', '--approve', p.planHash], ENV, repo)
  assert.equal(r.json.results[0].status, 'failed'); assert.match(r.json.results[0].error, /uncommitted/)
  execFileSync('git', ['checkout', '--', 'src/checkout.ts'], { cwd: repo })
})

test('approved apply fixes Flagsmith (via the CLI) and the code, then verify proves it', async () => {
  const p = JSON.parse(readFileSync(planFile, 'utf8'))
  const r = run('apply.mjs', ['--plan', planFile, '--execute', '--approve', p.planHash], ENV, repo)
  assert.equal(r.json.status, 'applied', r.raw)
  assert.equal(await getKey(), 'one_click')
  const src = readFileSync(join(repo, 'src/checkout.ts'), 'utf8')
  assert.match(src, /getExperimentFlag\('checkout_flow'\)\?\.value/)
  assert.match(src, /trackEvent\('purchase_completed'/)
  assert.match(src, /eventsApiUrl: 'http:\/\/127\.0\.0\.1:8000\/api\/'/)
  const v = run('verify.mjs', ['--env', LAB.envKey, '--plan', planFile, '--repo', repo], ENV, repo)
  assert.equal(v.json.status, 'verified', v.raw)
  assert.ok(v.json.notProven.length > 0, 'verify must state what it cannot prove')
  assert.match(readFileSync(join(repo, '.flagsmith-doctor/audit.jsonl'), 'utf8'), /"event":"applied"/)
})

test.after(async () => { await setKey(null) })
