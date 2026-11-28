// Shared helpers. Zero dependencies. Every Flagsmith call goes through the official CLI (`flagsmith`),
// always with --json/--jq so only the fields we need enter the agent's context.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { closeSync, constants, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, statSync, writeSync } from 'node:fs'
import { join, resolve } from 'node:path'

export const PROD_RE = /(^|[^a-z])(prod|production|live)([^a-z]|$)/i

/** The CLI is resolved from FLAGSMITH_BIN or PATH only. We never search the working directory (or its parents) for
 *  executables: a cloned repo must not be able to plant a binary that receives your credentials. */
export function resolveBin() {
  return process.env.FLAGSMITH_BIN || 'flagsmith'
}

/** Environment handed to the CLI: only what it needs (PATH/HOME/locale + FLAGSMITH_*), nothing else from the shell. */
export function cliEnv() {
  const keep = /^(PATH|HOME|USER|LANG|LC_\w+|TMPDIR|TERM|XDG_\w+|SSL_CERT_\w+|HTTPS?_PROXY|NO_PROXY|FLAGSMITH_\w+)$/i
  return { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => keep.test(k))), FLAGSMITH_NO_INPUT: '1' }
}

/** Server-supplied strings that go into CLI arguments must be boring. */
export const SAFE_VALUE = /^[A-Za-z0-9][A-Za-z0-9_. -]{0,99}$/

/** Redact anything that looks like a credential from text we might print. */
export const redact = (s) => String(s).replace(/(Token|Api-Key|Bearer)\s+[A-Za-z0-9._-]{8,}/gi, '$1 [redacted]').replace(/\b(FLAGSMITH_API_KEY\w*=)\S+/g, '$1[redacted]')

export function ctx(opts = {}) {
  return {
    bin: resolveBin(),
    apiUrl: opts.apiUrl ?? process.env.FLAGSMITH_API_URL,
    env: opts.env ?? process.env.FLAGSMITH_ENVIRONMENT,
    project: opts.project ?? process.env.FLAGSMITH_PROJECT,
  }
}

/** Run the Flagsmith CLI. Returns { ok, out } where out is parsed JSON when --json/--jq is used. Never throws. */
export function cli(c, args, { json = true } = {}) {
  const base = []
  if (c.apiUrl) base.push('--api-url', c.apiUrl)
  if (c.project) base.push('-p', String(c.project))
  if (c.env) base.push('-e', c.env)
  const argv = [...base, ...args, ...(json && !args.includes('--jq') ? ['--json'] : [])]
  // The CLI can print "Error: ..." on stderr and still exit 0, so judge failure by both.
  const r = spawnSync(c.bin, argv, { env: cliEnv(), encoding: 'utf8', timeout: 30_000 })
  const err = (r.stderr ?? '').trim()
  if (r.error || r.status !== 0 || /^Error:/m.test(err)) return { ok: false, error: redact(err || String(r.error ?? `exit ${r.status}`)).split('\n').slice(0, 3).join(' ') }
  const text = (r.stdout ?? '').trim()
  if (!json) return { ok: true, out: text }
  try { return { ok: true, out: text ? JSON.parse(text) : null } } catch { return { ok: true, out: text } }
}
export const api = (c, path, jq) => cli(c, ['api', path, ...(jq ? ['--jq', jq] : [])])

export const sha = (o) => createHash('sha256').update(JSON.stringify(o)).digest('hex').slice(0, 16)

const SKIP = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'coverage', '.flagsmith-doctor', '.turbo'])
export function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue
    const p = join(dir, name), st = statSync(p)
    if (st.isDirectory()) walk(p, out)
    else if (/\.(m?[jt]sx?|vue|svelte)$/.test(name) && st.size < 400_000) out.push(p)
  }
  return out
}

/** Extract the balanced {...} object literal that starts at or after `from`. */
export function objectLiteral(src, from) {
  const start = src.indexOf('{', from)
  if (start < 0) return null
  let depth = 0
  for (let i = start; i < src.length; i++) {
    if (src[i] === '{') depth++
    else if (src[i] === '}' && --depth === 0) return { start, end: i + 1, text: src.slice(start, i + 1) }
  }
  return null
}
export const lineOf = (src, idx) => src.slice(0, idx).split('\n').length

export function lev(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) d[0][j] = j
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
  return d[a.length][b.length]
}
export const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'))

/** Write inside <root>/.flagsmith-doctor/ without following symlinks: a hostile repo could point that directory or
 *  the file at something else (e.g. ~/.zshrc). Refuses symlinked directories/files and uses O_NOFOLLOW. */
export function safeWrite(root, name, data, { append = false } = {}) {
  const real = realpathSync(root)
  const dir = join(real, '.flagsmith-doctor')
  if (existsSync(dir)) {
    if (lstatSync(dir).isSymbolicLink() || !lstatSync(dir).isDirectory()) throw new Error('.flagsmith-doctor is a symlink or not a directory; refusing to write')
    if (!realpathSync(dir).startsWith(real)) throw new Error('.flagsmith-doctor resolves outside the repo; refusing to write')
  } else mkdirSync(dir, { mode: 0o755 })
  const file = join(dir, name)
  if (existsSync(file) && lstatSync(file).isSymbolicLink()) throw new Error(`${name} is a symlink; refusing to write`)
  const fd = openSync(file, constants.O_WRONLY | constants.O_CREAT | constants.O_NOFOLLOW | (append ? constants.O_APPEND : constants.O_TRUNC), 0o644)
  try { writeSync(fd, data) } finally { closeSync(fd) }
  return file
}
