// Measures how much text enters an agent's context: (A) an exploratory raw-CLI baseline vs (B) this skill's scripts.
// Token counts are ESTIMATES (characters / 4); no tokenizer is available offline.
// To look like a real project it temporarily adds 40 ordinary flags to the LOCAL lab project and deletes them afterwards.
import { cpSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
const lab = JSON.parse(readFileSync(join(homedir(), '.config/flagscope/lab.json'), 'utf8'))
const b = { projectId: lab.projectId, envKey: lab.envKey }
const HERE = import.meta.dirname, S = resolve(HERE, '../../scripts')
const BIN = resolve(HERE, '../../../../node_modules/.bin/flagsmith')
const ENV = { ...process.env, FLAGSMITH_API_URL: 'http://127.0.0.1:8000', FLAGSMITH_API_KEY_127_0_0_1_8000: lab.masterKey, FLAGSMITH_BIN: BIN, FLAGSMITH_NO_INPUT: '1' }
const sh = (cmd, args, cwd) => { const r = spawnSync(cmd, args, { env: ENV, encoding: 'utf8', cwd }); return (r.stdout ?? '') + (r.stderr ?? '') }

const ADMIN = { 'Content-Type': 'application/json', Authorization: `Token ${lab.token}` }
// retry: the server closes idle keep-alive sockets, which makes Node's fetch fail once in a while
const api = async (method, path, body) => { for (let i = 0; ; i++) { try { const r = await fetch(`http://127.0.0.1:8000/api/v1${path}`, { method, headers: ADMIN, body: body && JSON.stringify(body) }); const t = await r.text(); return t ? JSON.parse(t) : null } catch (e) { if (i >= 3) throw e; await new Promise((ok) => setTimeout(ok, 300)) } } }
const AREAS = ['checkout', 'search', 'onboarding', 'billing', 'profile', 'inbox', 'admin', 'reports']
const noise = []
for (let i = 1; i <= 40; i++) { const f = await api('POST', `/projects/${lab.projectId}/features/`, { name: `bench_${AREAS[i % 8]}_${String(i).padStart(2, '0')}`, description: `Gradual rollout of the ${AREAS[i % 8]} improvement #${i}; owner team-${i % 5}; remove after launch review.`, default_enabled: i % 3 === 0, initial_value: i % 4 === 0 ? JSON.stringify({ limit: i, mode: 'beta' }) : null, type: 'STANDARD' }); noise.push(f.id) }
try {
const repo = mkdtempSync(join(tmpdir(), 'bench-'))
cpSync(resolve(HERE, '../fixtures/broken-shop'), repo, { recursive: true })
const cf = join(repo, 'src/checkout.ts'); writeFileSync(cf, readFileSync(cf, 'utf8').replace('REPLACED_BY_TEST', b.envKey))
execFileSync('git', ['init', '-q'], { cwd: repo }); execFileSync('git', ['add', '-A'], { cwd: repo }); execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'x'], { cwd: repo })

const P = `api/v1/environments/${b.envKey}`
const g = ['-p', String(b.projectId), '-e', b.envKey]
const baseline = [
  ['flag list --json', sh(BIN, [...g, 'flag', 'list', '--json'])],
  ['feature list --json', sh(BIN, [...g, 'feature', 'list', '--json'])],
  ['feature get checkout_flow --json', sh(BIN, [...g, 'feature', 'get', 'checkout_flow', '--json'])],
  ['feature variant list checkout_flow --json', sh(BIN, [...g, 'feature', 'variant', 'list', 'checkout_flow', '--json'])],
  ['api experiments (raw)', sh(BIN, [...g, 'api', `${P}/experiments/`])],
  ['api experiment-metrics (raw)', sh(BIN, [...g, 'api', `${P}/experiment-metrics/`])],
  ['api warehouse-connections (raw)', sh(BIN, [...g, 'api', `${P}/warehouse-connections/`])],
  ['read src/checkout.ts', readFileSync(cf, 'utf8')],
]
const run = (script, args) => sh('node', [join(S, script), ...args], repo)
const d = run('diagnose.mjs', ['--env', b.envKey, '--repo', repo])
const a = run('apply.mjs', ['--env', b.envKey, '--repo', repo])
const skill = [['diagnose.mjs', d], ['apply.mjs (dry-run)', a]]
const tok = (s) => Math.ceil(s.length / 4)
const sum = (xs) => xs.reduce((n, [, s]) => n + s.length, 0)
console.log('\nA. Exploratory raw-CLI baseline (illustrative minimum an agent would read)')
for (const [n, s] of baseline) console.log(`  ${n.padEnd(44)} ${String(s.length).padStart(7)} chars ~${String(tok(s)).padStart(6)} tokens`)
console.log(`  ${'TOTAL'.padEnd(44)} ${String(sum(baseline)).padStart(7)} chars ~${String(Math.ceil(sum(baseline) / 4)).padStart(6)} tokens`)
console.log('\nB. flagsmith-experiment-doctor (diagnose + dry-run plan)')
for (const [n, s] of skill) console.log(`  ${n.padEnd(44)} ${String(s.length).padStart(7)} chars ~${String(tok(s)).padStart(6)} tokens`)
console.log(`  ${'TOTAL'.padEnd(44)} ${String(sum(skill)).padStart(7)} chars ~${String(Math.ceil(sum(skill) / 4)).padStart(6)} tokens`)
console.log(`\nReduction: ${(100 * (1 - sum(skill) / sum(baseline))).toFixed(0)}% fewer characters. Estimate = chars/4; baseline omits any extra exploration an agent might do.`)
try { const j = JSON.parse(d); console.log(`diagnose found: ${j.findings.map((f) => f.id.split(':')[0]).join(', ')}`) } catch { console.log('diagnose did not return JSON:', d.slice(0, 200)) }
} finally { for (const id of noise) await api('DELETE', `/projects/${lab.projectId}/features/${id}/`) ; console.log(`(cleaned up ${noise.length} temporary flags)`) }
