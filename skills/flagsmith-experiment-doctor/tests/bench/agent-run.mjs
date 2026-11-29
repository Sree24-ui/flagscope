// Measures a real agent run: copies the broken-shop fixture into a temp git repo with the skill installed, runs Claude Code headless (diagnose + dry-run only), redacts lab keys from the output and checks src/ is unchanged. Needs the lab (npm run lab:up && npm run demo) and a signed-in `claude` CLI.
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
const ROOT = fileURLToPath(new URL('../../../../', import.meta.url)), OUT = process.argv[2] ?? join(tmpdir(), 'agent-run.raw.json')
const lab = JSON.parse(readFileSync(join(homedir(), '.config/flagscope/lab.json'), 'utf8'))
await fetch('http://127.0.0.1:5173/lab/reset', { method: 'POST', headers: { 'X-Lab': '1', Origin: 'http://127.0.0.1:5173' } })
const repo = mkdtempSync(join(tmpdir(), 'agentrun-'))
cpSync(join(ROOT, 'skills/flagsmith-experiment-doctor/tests/fixtures/broken-shop'), repo, { recursive: true })
const cf = join(repo, 'src/checkout.ts'); writeFileSync(cf, readFileSync(cf, 'utf8').replace('REPLACED_BY_TEST', lab.envKey))
cpSync(join(ROOT, 'skills/flagsmith-experiment-doctor'), join(repo, '.claude/skills/flagsmith-experiment-doctor'), { recursive: true, filter: (p) => !p.includes('/tests') })
for (const a of [['init', '-q'], ['add', '-A'], ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'x']]) execFileSync('git', a, { cwd: repo })
const env = { ...process.env, FLAGSMITH_API_URL: 'http://127.0.0.1:8000', FLAGSMITH_API_KEY_127_0_0_1_8000: lab.masterKey, FLAGSMITH_BIN: join(ROOT, 'node_modules/.bin/flagsmith'), PATH: `${join(ROOT, 'node_modules/.bin')}:${process.env.PATH}` }
const prompt = 'Our checkout A/B test in this repo records no exposures and the metric never moves. Flagsmith is self-hosted at http://127.0.0.1:8000. Use the flagsmith-experiment-doctor skill: diagnose, then show me the repair plan and the dry-run. Do not apply anything; I will approve separately.'
const r = spawnSync('claude', ['-p', prompt, '--model', 'claude-sonnet-5-5', '--output-format', 'json', '--setting-sources', 'project', '--strict-mcp-config', '--no-session-persistence', '--permission-mode', 'default', '--allowedTools', 'Bash(node:*)', 'Read', 'Glob', 'Grep', 'Skill'], { cwd: repo, env, encoding: 'utf8', maxBuffer: 1 << 26, timeout: 900_000 })
const red = (s) => String(s ?? '').split(lab.envKey).join('<sdk-key>').split(lab.masterKey).join('<master-key>')
writeFileSync(OUT, red(r.stdout)); writeFileSync(OUT + '.err', red(r.stderr))
// state check: the run must not have changed the repo or the server
const dirty = execFileSync('git', ['status', '--porcelain', '--', 'src'], { cwd: repo, encoding: 'utf8' })
console.log(JSON.stringify({ exit: r.status, repoSrcUnchanged: dirty === '', repo }))
