// Measures how much TEXT enters an agent's context in one scenario: (A) an exploratory raw-CLI baseline vs (B) this skill.
// What is MEASURED: characters actually printed by each command / read from each file. What is ESTIMATED: "tokens" = chars / 4
// (no tokenizer is available offline; real counts vary by model, typically within ~20%). The baseline is a defined, illustrative
// exploration, not "what every agent does". Run at two project sizes to show how each side scales.
// To look like a real project it temporarily adds N ordinary flags to the LOCAL lab project and deletes them afterwards.
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
const lab = JSON.parse(readFileSync(process.env.FLAGSCOPE_LAB_FILE ?? join(homedir(), '.config/flagscope/lab.json'), 'utf8'))
const b = { projectId: lab.projectId, envKey: lab.envKey }
const HERE = import.meta.dirname, S = resolve(HERE, '../../scripts'), SKILL_MD = resolve(HERE, '../../SKILL.md')
const BIN = resolve(HERE, '../../../../node_modules/.bin/flagsmith')
const ENV = { ...process.env, FLAGSMITH_API_URL: 'http://127.0.0.1:8000', FLAGSMITH_API_KEY_127_0_0_1_8000: lab.masterKey, FLAGSMITH_BIN: BIN, FLAGSMITH_NO_INPUT: '1' }
const sh = (cmd, args, cwd) => { const r = spawnSync(cmd, args, { env: ENV, encoding: 'utf8', cwd }); return (r.stdout ?? '') + (r.stderr ?? '') }
const ADMIN = { 'Content-Type': 'application/json', Authorization: `Token ${lab.token}` }
const api = async (method, path, body) => { for (let i = 0; ; i++) { try { const r = await fetch(`http://127.0.0.1:8000/api/v1${path}`, { method, headers: ADMIN, body: body && JSON.stringify(body) }); const t = await r.text(); return t ? JSON.parse(t) : null } catch (e) { if (i >= 3) throw e; await new Promise((ok) => setTimeout(ok, 300)) } } }
const AREAS = ['checkout', 'search', 'onboarding', 'billing', 'profile', 'inbox', 'admin', 'reports']
const tok = (c) => Math.ceil(c / 4)

async function scenario(noiseN) {
  const noise = []
  for (let i = 1; i <= noiseN; i++) { const f = await api('POST', `/projects/${lab.projectId}/features/`, { name: `bench_${AREAS[i % 8]}_${String(i).padStart(2, '0')}`, description: `Gradual rollout of the ${AREAS[i % 8]} improvement #${i}; owner team-${i % 5}; remove after launch review.`, default_enabled: i % 3 === 0, initial_value: i % 4 === 0 ? JSON.stringify({ limit: i, mode: 'beta' }) : null, type: 'STANDARD' }); noise.push(f.id) }
  try {
    const repo = mkdtempSync(join(tmpdir(), 'bench-'))
    cpSync(resolve(HERE, '../fixtures/broken-shop'), repo, { recursive: true })
    const cf = join(repo, 'src/checkout.ts'); writeFileSync(cf, readFileSync(cf, 'utf8').replace('REPLACED_BY_TEST', b.envKey))
    for (const a of [['init', '-q'], ['add', '-A'], ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'x']]) execFileSync('git', a, { cwd: repo })
    const P = `api/v1/environments/${b.envKey}`, g = ['-p', String(b.projectId), '-e', b.envKey]
    const baseline = [['flag list --json', sh(BIN, [...g, 'flag', 'list', '--json'])], ['feature list --json', sh(BIN, [...g, 'feature', 'list', '--json'])], ['feature get checkout_flow --json', sh(BIN, [...g, 'feature', 'get', 'checkout_flow', '--json'])], ['feature variant list --json', sh(BIN, [...g, 'feature', 'variant', 'list', 'checkout_flow', '--json'])], ['api experiments (raw)', sh(BIN, [...g, 'api', `${P}/experiments/`])], ['api experiment-metrics (raw)', sh(BIN, [...g, 'api', `${P}/experiment-metrics/`])], ['api warehouse-connections (raw)', sh(BIN, [...g, 'api', `${P}/warehouse-connections/`])], ['read src/checkout.ts', readFileSync(cf, 'utf8')]]
    const run = (script, args) => sh('node', [join(S, script), ...args], repo)
    const skill = [['SKILL.md (loaded once)', readFileSync(SKILL_MD, 'utf8')], ['diagnose.mjs', run('diagnose.mjs', ['--env', b.envKey, '--repo', repo])], ['apply.mjs (dry-run)', run('apply.mjs', ['--env', b.envKey, '--repo', repo])], ['verify.mjs', run('verify.mjs', ['--env', b.envKey, '--repo', repo])]]
    return { flags: noiseN + 1, baseline, skill, ok: JSON.parse(skill[1][1]).findings.length }
  } finally { for (const id of noise) await api('DELETE', `/projects/${lab.projectId}/features/${id}/`); }
}
const out = []
for (const n of [0, 40]) out.push(await scenario(n))
for (const r of out) {
  const A = r.baseline.reduce((a, [, s]) => a + s.length, 0), B = r.skill.reduce((a, [, s]) => a + s.length, 0), Bno = r.skill.slice(1).reduce((a, [, s]) => a + s.length, 0)
  console.log(`\n== project with ${r.flags} flag(s), ${r.ok} planted findings ==`)
  for (const [n, s] of r.baseline) console.log(`  A  ${n.padEnd(34)} ${String(s.length).padStart(7)} chars`)
  for (const [n, s] of r.skill) console.log(`  B  ${n.padEnd(34)} ${String(s.length).padStart(7)} chars`)
  console.log(`  A total ${A} chars (~${tok(A)} tokens est.) | B total ${B} chars (~${tok(B)} tokens est.; ${Bno} chars without the one-time SKILL.md load) | B is ${(100 * (1 - B / A)).toFixed(0)}% smaller incl. SKILL.md, ${(100 * (1 - Bno / A)).toFixed(0)}% excl.`)
}
console.log('\nMeasured: characters printed/read. Estimated: tokens = chars/4. Baseline = the 8 listed commands/reads only; an agent may do more or less.')
