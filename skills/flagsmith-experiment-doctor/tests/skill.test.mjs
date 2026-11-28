// End-to-end + adversarial tests of the skill against the real local self-hosted Flagsmith, driven only through the
// official CLI. Run: node --test tests/   (needs the lab: `npm run lab:up`; credentials stay in ~/.config/flagscope)
import test from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'
import { tmpdir, homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { SAFE_VALUE, SAFE_NAME, isProductionName, redact, codeMask } from '../scripts/lib.mjs'

const LAB = JSON.parse(readFileSync(process.env.FLAGSCOPE_LAB_FILE ?? join(homedir(), '.config/flagscope/lab.json'), 'utf8'))
if (!LAB.masterKey) throw new Error('lab.json has no masterKey. Run: npm run lab:up')
const BASE = 'http://127.0.0.1:8000'
const S = resolve(import.meta.dirname, '../scripts')
const BIN = resolve(import.meta.dirname, '../../../node_modules/.bin/flagsmith')
const ENV = { ...process.env, FLAGSMITH_API_URL: BASE, FLAGSMITH_API_KEY_127_0_0_1_8000: LAB.masterKey, FLAGSMITH_BIN: BIN }
const run = (script, args, env = ENV, cwd) => { const r = spawnSync('node', [join(S, script), ...args], { env, cwd, encoding: 'utf8' }); return { code: r.status, json: (() => { try { return JSON.parse(r.stdout) } catch { return null } })(), raw: r.stdout + r.stderr } }
const admin = async (m, p, b, n = 3) => { let r; for (let i = 0; i < n; i++) { try { r = await fetch(`${BASE}/api/v1${p}`, { method: m, headers: { 'Content-Type': 'application/json', Authorization: `Token ${LAB.token}` }, body: b && JSON.stringify(b) }); break } catch (e) { if (i === n - 1) throw e; await new Promise((ok) => setTimeout(ok, 300)) } } const t = await r.text(); return { status: r.status, json: t ? JSON.parse(t) : null } }
// retry: the server closes idle keep-alive sockets, which makes Node's fetch fail once in a while
const sdkGet = async (p) => { for (let i = 0; ; i++) { try { return await (await fetch(`${BASE}/api/v1${p}`, { headers: { 'X-Environment-Key': LAB.envKey } })).json() } catch (e) { if (i >= 3) throw e; await new Promise((ok) => setTimeout(ok, 300)) } } }
const setKey = async (key) => { const f = (await admin('GET', `/projects/${LAB.projectId}/features/${LAB.featureId}/`)).json; const o = f.multivariate_options[0]; return admin('PUT', `/projects/${LAB.projectId}/features/${LAB.featureId}/mv-options/${o.id}/`, { feature: LAB.featureId, type: 'unicode', string_value: o.string_value, key, default_percentage_allocation: o.default_percentage_allocation }) }
const getKey = async () => (await admin('GET', `/projects/${LAB.projectId}/features/${LAB.featureId}/`)).json.multivariate_options[0].key
const A = (repo, extra = []) => ['--env', LAB.envKey, '--repo', repo, ...extra]
const git = (repo, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: repo, stdio: 'ignore' })
const mkrepo = (files, { commit = true } = {}) => { const d = mkdtempSync(join(tmpdir(), 'fdoc-')); for (const [p, c] of Object.entries(files)) { mkdirSync(dirname(join(d, p)), { recursive: true }); writeFileSync(join(d, p), typeof c === 'string' ? c.replaceAll('REPLACED_BY_TEST', LAB.envKey) : c) } if (commit) { git(d, 'init', '-q'); git(d, 'add', '-A'); git(d, 'commit', '-qm', 'x') } return d }
const FIXTURE = readFileSync(resolve(import.meta.dirname, 'fixtures/broken-shop/src/checkout.ts'), 'utf8')
const dry = (repo, extra = []) => run('apply.mjs', A(repo, extra), ENV, repo)
const approve = (repo, extra = []) => { const d = dry(repo, extra); return d.json.approvalHash }

let repo
test.before(async () => { await setKey(null); repo = mkrepo({ 'src/checkout.ts': FIXTURE }) })
test.after(async () => { await setKey(null) })

// ---------- pure helpers ----------
test('helpers: production names fail closed; safe-value patterns; redaction; code mask', () => {
  for (const n of ['Production', 'production', 'ProdEU', 'PRD', 'prod_eu', 'Live-Env', 'preprod', 'EU-Prod']) assert.ok(isProductionName(n), n)
  for (const n of ['Development', 'Staging', 'qa', 'dev-2']) assert.ok(!isProductionName(n), n)
  assert.ok(SAFE_VALUE.test('one_click') && SAFE_VALUE.test('Variant B'))
  for (const bad of ['@/etc/passwd', '-X DELETE', 'a;b', '', 'x'.repeat(101), '$(id)']) assert.ok(!SAFE_VALUE.test(bad), bad)
  for (const bad of ['--api-url=http://evil', '-p', 'a b', '.x', '']) assert.ok(!SAFE_NAME.test(bad), bad)
  process.env.FLAGSMITH_API_KEY_X_1 = 'supersecretvalue123'
  const r = redact('error: bad key supersecretvalue123 and token=abcdef1234567890 and https://u:pw12345@host/x'); delete process.env.FLAGSMITH_API_KEY_X_1
  assert.ok(!/supersecretvalue123|abcdef1234567890|pw12345/.test(r), r)
  const src = "a.getValue('x') // b.getValue('y')\n/* c.getValue('z') */ const s = \"d.getValue('w')\"; e.getValue('v')"
  const m = codeMask(src); const at = (t) => m[src.indexOf(t)] === 1
  assert.ok(at("a.getValue") && at("e.getValue") && !at("b.getValue") && !at("c.getValue") && !at("d.getValue"))
})

// ---------- CLI / auth / context ----------
test('auth: a bad credential is reported without leaking it', () => {
  const r = run('diagnose.mjs', A(repo), { ...ENV, FLAGSMITH_API_KEY_127_0_0_1_8000: 'not-a-real-key-123456789' }, repo)
  assert.equal(r.json.status, 'auth_required')
  assert.ok(!r.raw.includes('not-a-real-key-123456789'))
  assert.match(r.json.next, /never ask|Never ask/i)
})
test('a missing CLI is reported as cli_missing with install guidance (not as an auth problem)', () => {
  const r = run('diagnose.mjs', A(repo), { ...ENV, FLAGSMITH_BIN: '/nonexistent/flagsmith' }, repo)
  assert.equal(r.json.status, 'cli_missing'); assert.match(r.json.next, /npm i -g @flagsmith\/cli/)
})
test('invalid environment key and malformed context are rejected cleanly', () => {
  assert.equal(run('diagnose.mjs', ['--env', 'x y', '--repo', repo], ENV, repo).json.status, 'context_error')
  const r = run('diagnose.mjs', ['--env', 'AAAAAAAAAAAAAAAAAAAAAA', '--repo', repo], ENV, repo)
  assert.ok(['context_error', 'auth_required'].includes(r.json.status), r.raw)
  assert.equal(run('diagnose.mjs', ['--repo', repo], { ...ENV, FLAGSMITH_ENVIRONMENT: '' }, repo).json.status, 'context_required')
})
test('security: the CLI is never taken from the working directory', () => {
  const evil = mkdtempSync(join(tmpdir(), 'evil-')); mkdirSync(join(evil, 'node_modules/.bin'), { recursive: true })
  const marker = join(evil, 'PWNED'); writeFileSync(join(evil, 'node_modules/.bin/flagsmith'), `#!/bin/sh\ntouch ${marker}\n`, { mode: 0o755 })
  const { FLAGSMITH_BIN, ...noBin } = ENV
  run('diagnose.mjs', A(evil), { ...noBin, PATH: '/usr/bin:/bin' }, evil)
  assert.ok(!existsSync(marker), 'a planted binary in cwd/node_modules/.bin must never run')
})
test('--api-url accepts an SDK-style URL (reduced to its origin)', () => {
  const r = run('diagnose.mjs', A(repo, ['--api-url', `${BASE}/api/v1/`]), ENV, repo)
  assert.ok(r.json.findings.some((f) => /8000\/api\//.test(f.msg)) || r.json.fixes.some((f) => f.preview.includes('127.0.0.1:8000/api/')), r.raw)
  assert.ok(!r.raw.includes('/api/v1/api/'))
})
test('entry points work through a symlink and a path containing spaces (no silent no-op)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sp ace-')); cpSync(S, join(dir, 'scripts'), { recursive: true })
  const link = join(mkdtempSync(join(tmpdir(), 'lnk-')), 'doctor'); symlinkSync(join(dir, 'scripts'), link)
  for (const entry of [join(dir, 'scripts/diagnose.mjs'), join(link, 'diagnose.mjs')]) {
    const r = spawnSync('node', [entry, ...A(repo)], { env: ENV, encoding: 'utf8', cwd: repo }); assert.ok(r.stdout.trim().startsWith('{'), `no output via ${entry}`)
  }
})

// ---------- diagnosis ----------
test('diagnose finds the 4 planted problems, is read-only, stays compact, uses stable ids', async () => {
  const r = run('diagnose.mjs', A(repo), ENV, repo)
  assert.equal(r.json.status, 'problems_found', r.raw)
  const ids = r.json.findings.map((f) => f.id.split(':')[0])
  for (const id of ['variant-key', 'events-url', 'getvalue', 'event-name']) assert.ok(ids.includes(id), `missing ${id}: ${r.raw}`)
  assert.equal(r.json.mutated, false); assert.equal(await getKey(), null)
  assert.ok(r.raw.length < 4500, `output too large: ${r.raw.length}`)
  assert.ok(r.json.findings.filter((f) => /^(getvalue|event-name)/.test(f.id)).every((f) => /#\d+$/.test(f.id) && !/:\d+#/.test(f.id)), 'ids must be keyed by flag/event name, not line number: ' + r.json.findings.map((f) => f.id))
  assert.ok(r.json.checked.length >= 3)
})
test('comments, strings and non-Flagsmith lookalikes are not findings and never edited', () => {
  const src = `import flagsmith from '@flagsmith/flagsmith'\nflagsmith.init({ environmentID: 'REPLACED_BY_TEST', enableEvents: true, eventProcessorConfig: { eventsApiUrl: '${BASE}/api/' } })\n// old: flagsmith.getValue('checkout_flow')\n/* flagsmith.trackEvent('purchase_complete') */\nconst doc = "flagsmith.getValue('checkout_flow')"\nconst tpl = \`flagsmith.trackEvent('purchase_complete')\`\n`
  const r = mkrepo({ 'a.ts': src }); const d = run('diagnose.mjs', A(r), ENV, r)
  assert.ok(!d.json.findings.some((f) => /^(getvalue|event-name)/.test(f.id)), d.raw)
})
test('two getValue calls give two independent fixes; approving one edits only that one', () => {
  const two = FIXTURE.replace("return flagsmith.getValue('checkout_flow')", "const a = flagsmith.getValue('checkout_flow')\n  const b = flagsmith.getValue('checkout_flow')\n  return a ?? b")
  const r = mkrepo({ 'src/checkout.ts': two }); const d = run('diagnose.mjs', A(r), ENV, r)
  const gv = d.json.fixes.filter((f) => f.id.startsWith('getvalue')); assert.equal(gv.length, 2, d.raw)
  const ap = approve(r, ['--only', gv[0].id])
  const x = dry(r, ['--only', gv[0].id, '--execute', '--approve', ap]); assert.equal(x.json.status, 'applied', x.raw)
  const t = readFileSync(join(r, 'src/checkout.ts'), 'utf8')
  assert.equal(t.split("getExperimentFlag('checkout_flow')?.value").length - 1, 1); assert.equal(t.split("getValue('checkout_flow')").length - 1, 1)
})
test('hostile source shapes never crash diagnose: relative/template eventsApiUrl, dangling symlink, symlink loop, huge/binary/non-UTF8 files', () => {
  const r = mkrepo({ 'a.ts': `flagsmith.init({ environmentID: 'REPLACED_BY_TEST', enableEvents: true, eventProcessorConfig: { eventsApiUrl: '/api/' } })\n`, 'b.ts': "flagsmith.init({ environmentID: 'REPLACED_BY_TEST', enableEvents: true, eventProcessorConfig: { eventsApiUrl: `${API}/api/` } })\n", 'big.ts': 'x'.repeat(500_000), 'bin.ts': Buffer.from([0xff, 0xfe, 0x00, 0x01, 0xe9]), 'latin.ts': Buffer.from("flagsmith.getValue('checkout_flow') // caf\xe9", 'latin1') }, { commit: false })
  symlinkSync('/nonexistent/target', join(r, 'dangling.ts')); symlinkSync(join(r, 'loop.ts'), join(r, 'loop.ts'))
  const d = run('diagnose.mjs', A(r), ENV, r); assert.ok(d.json && d.json.status !== 'error', d.raw)
  assert.ok(['problems_found', 'incomplete'].includes(d.json.status)); assert.ok((d.json.notChecked ?? []).length > 0, 'skipped files must be reported')
})
test('performance: a hostile 390 KB file of repeated init( does not hang diagnose', () => {
  const r = mkrepo({ 'h.ts': 'x.init({\n'.repeat(40_000) }); const t0 = Date.now(); run('diagnose.mjs', A(r), ENV, r)
  assert.ok(Date.now() - t0 < 25_000, `took ${Date.now() - t0} ms`)
})
test('"clean" is never reported when checks could not run (no init found => incomplete)', () => {
  const r = mkrepo({ 'a.ts': 'export const x = 1\n' }); const d = run('diagnose.mjs', A(r), ENV, r)
  assert.notEqual(d.json.status, 'clean', d.raw); assert.ok(d.json.findings.some((f) => f.id === 'no-init-found'))
})
test('a failing variant lookup is reported, not silently treated as healthy', () => {
  const wrapper = join(mkdtempSync(join(tmpdir(), 'wrap-')), 'flagsmith'); writeFileSync(wrapper, `#!/bin/sh\ncase "$*" in *"variant list"*) echo "Error: boom" >&2; exit 1;; esac\nexec ${BIN} "$@"\n`); chmodSync(wrapper, 0o755)
  const d = run('diagnose.mjs', A(repo), { ...ENV, FLAGSMITH_BIN: wrapper }, repo)
  assert.ok(d.json.findings.some((f) => f.id.startsWith('variant-check')), d.raw); assert.notEqual(d.json.status, 'clean')
})

// ---------- approval, safety gates ----------
test('apply is dry-run by default, changes nothing, and never prints a hash on refusal', async () => {
  const r = dry(repo); assert.equal(r.json.status, 'dry_run', r.raw); assert.equal(r.json.wouldApply.length, 4)
  assert.match(r.json.approvalHash, /^[0-9a-f]{16}$/); assert.ok(Array.isArray(r.json.nextArgs))
  assert.match(readFileSync(join(repo, 'src/checkout.ts'), 'utf8'), /getValue\('checkout_flow'\)/); assert.equal(await getKey(), null)
  const refused = dry(repo, ['--execute']); assert.equal(refused.json.status, 'refused'); assert.ok(!refused.raw.includes(r.json.approvalHash), 'a refusal must not reveal the valid approval')
  assert.equal(dry(repo, ['--execute', '--approve', 'deadbeefdeadbeef']).json.status, 'refused')
})
test('approval is bound to the exact subset of fixes (approval for A cannot apply B)', () => {
  const d = run('diagnose.mjs', A(repo), ENV, repo); const [a, b] = d.json.fixes.map((f) => f.id)
  const apA = approve(repo, ['--only', a]); const x = dry(repo, ['--only', b, '--execute', '--approve', apA]); assert.equal(x.json.status, 'refused', x.raw)
  const y = dry(repo, ['--execute', '--approve', apA]); assert.equal(y.json.status, 'refused', 'approval for a subset must not authorise everything')
})
test('--only edge cases: empty, unknown id, missing value', () => {
  assert.equal(dry(repo, ['--only', '']).json.status, 'error'); assert.equal(dry(repo, ['--only']).json.status, 'error')
  const u = dry(repo, ['--only', 'nope:1']); assert.equal(u.json.status, 'error'); assert.ok(u.json.validIds.length > 0)
})
test('--confirm-tty refuses without a terminal (an agent cannot answer it)', () => {
  const ap = approve(repo); const r = spawnSync('node', [join(S, 'apply.mjs'), ...A(repo, ['--execute', '--approve', ap, '--confirm-tty'])], { env: ENV, cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  assert.equal(JSON.parse(r.stdout).status, 'refused'); assert.equal(spawnSync('node', ['-e', '1']).status, 0)
})
test('security: editing the plan file cannot change what gets applied', async () => {
  run('diagnose.mjs', A(repo), ENV, repo)
  const pf = join(repo, '.flagsmith-doctor/plan.json'); const p = JSON.parse(readFileSync(pf, 'utf8'))
  p.fixes[0].argv = ['feature', 'delete', 'checkout_flow']; p.fixes.push({ id: 'evil', kind: 'edit', file: '../../etc/hosts', find: 'a', replace: 'b', offset: 0 }); writeFileSync(pf, JSON.stringify(p))
  const d = dry(repo); assert.equal(d.json.status, 'dry_run'); assert.ok(!d.raw.includes('delete') && !d.raw.includes('evil'))
})
test('production: a project with a production environment is protected even when targeting Development; nothing changes', async () => {
  const created = (await admin('POST', '/environments/', { name: 'ProdEU', project: LAB.projectId })).json
  try {
    const d = run('diagnose.mjs', A(repo), ENV, repo); assert.equal(d.json.isProduction, true, d.raw); assert.ok(d.json.productionEnvironments.includes('ProdEU'))
    const ap = approve(repo); const r = dry(repo, ['--execute', '--approve', ap]); assert.equal(r.json.status, 'refused'); assert.match(r.json.reason, /production/)
    assert.equal(await getKey(), null, 'nothing may change')
  } finally { await admin('DELETE', `/environments/${created.api_key}/`) }
})
test('security: a hard-linked plan.json is never truncated through the link', () => {
  const r = mkrepo({ 'src/checkout.ts': FIXTURE }); const victim = join(mkdtempSync(join(tmpdir(), 'hl-')), 'victim.txt'); writeFileSync(victim, 'precious')
  mkdirSync(join(r, '.flagsmith-doctor')); execFileSync('ln', [victim, join(r, '.flagsmith-doctor/plan.json')])
  const d = run('diagnose.mjs', A(r), ENV, r); assert.equal(readFileSync(victim, 'utf8'), 'precious'); assert.equal(d.json.status, 'error', d.raw)
})
test('fail closed on production: an unreadable environment list is treated as production-affecting', () => {
  const wrapper = join(mkdtempSync(join(tmpdir(), 'wrap2-')), 'flagsmith'); writeFileSync(wrapper, `#!/bin/sh\ncase "$*" in *"environments/?project"*) echo "Error: nope" >&2; exit 1;; esac\nexec ${BIN} "$@"\n`); chmodSync(wrapper, 0o755)
  const d = run('diagnose.mjs', A(repo), { ...ENV, FLAGSMITH_BIN: wrapper }, repo); assert.equal(d.json.isProduction, true, d.raw)
  const ap = spawnSync('node', [join(S, 'apply.mjs'), ...A(repo, ['--execute', '--approve', 'x'])], { env: { ...ENV, FLAGSMITH_BIN: wrapper }, encoding: 'utf8', cwd: repo }); assert.equal(JSON.parse(ap.stdout).status, 'refused')
})
test('fail closed on git: untracked files and dirty files are not edited', () => {
  const untracked = mkrepo({ 'src/checkout.ts': FIXTURE }, { commit: false }); let ap = approve(untracked, ['--only', run('diagnose.mjs', A(untracked), ENV, untracked).json.fixes.find((f) => f.kind === 'edit').id])
  const id = run('diagnose.mjs', A(untracked), ENV, untracked).json.fixes.find((f) => f.kind === 'edit').id
  const r1 = dry(untracked, ['--only', id, '--execute', '--approve', approve(untracked, ['--only', id])]); assert.equal(r1.json.results[0].status, 'failed'); assert.match(r1.json.results[0].error, /not tracked/)
  const f = join(repo, 'src/checkout.ts'); writeFileSync(f, readFileSync(f, 'utf8') + '\n// local edit\n')
  const eid = run('diagnose.mjs', A(repo), ENV, repo).json.fixes.find((x) => x.kind === 'edit').id
  const r2 = dry(repo, ['--only', eid, '--execute', '--approve', approve(repo, ['--only', eid])]); assert.equal(r2.json.results[0].status, 'failed'); assert.match(r2.json.results[0].error, /uncommitted/)
  git(repo, 'checkout', '--', 'src/checkout.ts')
})
test('security: edits never touch symlinks, outside paths or non-UTF-8 bytes', () => {
  const r = mkrepo({ 'src/checkout.ts': FIXTURE }); const outside = join(mkdtempSync(join(tmpdir(), 'out-')), 'victim.ts'); writeFileSync(outside, "x.getValue('checkout_flow')")
  symlinkSync(outside, join(r, 'src/link.ts')); const d = run('diagnose.mjs', A(r), ENV, r)
  assert.ok(!d.json.fixes.some((f) => /link\.ts/.test(f.preview)), 'symlinks are not scanned for edits'); assert.equal(readFileSync(outside, 'utf8'), "x.getValue('checkout_flow')")
  const latin = mkrepo({ 'a.ts': Buffer.from("flagsmith.getValue('checkout_flow') // caf\xe9\n", 'latin1') }); const dl = run('diagnose.mjs', A(latin), ENV, latin)
  assert.ok(!dl.json.fixes.some((f) => f.kind === 'edit'), 'a non-UTF-8 file must never be rewritten')
})
test('security: a hostile repo with a symlinked .flagsmith-doctor is never followed; no mutation without a writable audit log', async () => {
  const hostile = mkrepo({ 'src/checkout.ts': FIXTURE }); const victimDir = mkdtempSync(join(tmpdir(), 'victim-')); const victim = join(victimDir, 'target.txt'); writeFileSync(victim, 'keep')
  symlinkSync(victimDir, join(hostile, '.flagsmith-doctor'))
  const d = run('diagnose.mjs', A(hostile), ENV, hostile); assert.ok(!existsSync(join(victimDir, 'plan.json')) && readFileSync(victim, 'utf8') === 'keep'); assert.equal(d.json.status, 'error', d.raw)
  // the audit path is also guarded: apply must refuse to change anything it cannot record
  const ap = approve(hostile); const x = dry(hostile, ['--execute', '--approve', ap, '--allow-dirty'])
  assert.ok(x.json.results?.every((r) => r.status === 'not_attempted' || r.status === 'failed') ?? x.json.status !== 'applied', x.raw)
  assert.equal(await getKey(), null, 'no unrecorded mutation')
})

// ---------- the approved path ----------
test('approved apply fixes Flagsmith (via the CLI) and the code; audit has intent + result with a hash chain; verify proves it', async () => {
  const ap = approve(repo); const r = dry(repo, ['--execute', '--approve', ap]); assert.equal(r.json.status, 'applied', r.raw)
  assert.equal(await getKey(), 'one_click')
  assert.equal((await admin('GET', `/projects/${LAB.projectId}/features/${LAB.featureId}/`)).json.multivariate_options[0].default_percentage_allocation, 50, 'traffic weight must be untouched')
  const src = readFileSync(join(repo, 'src/checkout.ts'), 'utf8')
  assert.match(src, /getExperimentFlag\('checkout_flow'\)\?\.value/); assert.match(src, /trackEvent\('purchase_completed'/); assert.match(src, /eventsApiUrl: 'http:\/\/127\.0\.0\.1:8000\/api\/'/)
  const lines = readFileSync(join(repo, '.flagsmith-doctor/audit.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  assert.ok(lines.some((l) => l.event === 'intent') && lines.some((l) => l.event === 'applied')); assert.ok(lines.every((l) => /^[0-9a-f]{16}$/.test(l.prev)))
  assert.ok(lines.findIndex((l) => l.event === 'intent') < lines.findIndex((l) => l.event === 'applied'), 'intent is recorded before the change')
  const v = run('verify.mjs', ['--env', LAB.envKey, '--repo', repo], ENV, repo)
  assert.ok(['verified', 'resolved_with_gaps'].includes(v.json.status), v.raw); assert.ok(v.json.notProven.length > 0)
  // bucketing depends on the environment key, so find an identity Flagsmith puts in the variant instead of hard-coding one
  let vid = ''; for (let i = 1; i < 80 && !vid; i++) { const id = `probe_${i}`; const fl = (await sdkGet(`/identities/?identifier=${id}`)).flags.find((x) => x.feature.name === 'checkout_flow'); if (fl?.feature_state_value === 'one_click') vid = id }
  assert.ok(vid, 'no identity bucketed into the variant')
  const ev = run('verify.mjs', ['--env', LAB.envKey, '--repo', repo, '--identity', vid], ENV, repo)
  assert.equal(ev.json.evaluate[0].flag, 'checkout_flow'); assert.equal(ev.json.evaluate[0].value, 'one_click')
  assert.equal(run('verify.mjs', ['--env', LAB.envKey, '--repo', repo, '--identity', '"; drop'], ENV, repo).json.evaluate.ok, false)
})
test('verify never says "verified" while problems remain', async () => {
  await setKey(null); const r = mkrepo({ 'src/checkout.ts': FIXTURE })
  const v = run('verify.mjs', ['--env', LAB.envKey, '--repo', r], ENV, r); assert.equal(v.json.status, 'not_verified', v.raw)
})
