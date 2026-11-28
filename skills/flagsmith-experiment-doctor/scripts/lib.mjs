// Shared helpers. Zero dependencies. Every Flagsmith call goes through the official CLI (`flagsmith`),
// always with --json/--jq so only the fields we need enter the agent's context.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { closeSync, constants, existsSync, fstatSync, ftruncateSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, realpathSync, renameSync, statSync, writeFileSync, writeSync, fchmodSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join, relative, resolve } from 'node:path'

/** Fail closed: anything that smells like production is production. Staging/dev must be named plainly. */
export const isProductionName = (name) => /(prod|prd|live)/i.test(String(name ?? ''))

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
/** Flag/feature names and ids: no leading dash, no spaces, so they can never be parsed as options. */
export const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/

/** Redact credentials from text we might print: Authorization-style values, key=value pairs, and the literal values of any
 *  FLAGSMITH_* secret in our own environment. Output is truncated. */
export function redact(s) {
  let t = String(s ?? '')
  for (const [k, v] of Object.entries(process.env)) if (/^FLAGSMITH_(API_KEY|ACCESS_TOKEN)/i.test(k) && v && v.length >= 6) t = t.split(v).join('[redacted]')
  t = t.replace(/(Token|Api-Key|Bearer)\s+[A-Za-z0-9._-]{8,}/gi, '$1 [redacted]').replace(/\b(FLAGSMITH_\w*(KEY|TOKEN)\w*=)\S+/gi, '$1[redacted]').replace(/\b((api[_-]?)?(key|token|secret|password)["']?\s*[:=]\s*["']?)[A-Za-z0-9._-]{8,}/gi, '$1[redacted]').replace(/\/\/[^/\s:@]+:[^/\s@]+@/g, '//[redacted]@')
  return t.length > 300 ? t.slice(0, 300) + '…' : t
}

export function ctx(opts = {}) {
  let apiUrl = opts.apiUrl ?? process.env.FLAGSMITH_API_URL
  // --api-url is an ORIGIN (https://host[:port]). Be forgiving: SDK init values like https://host/api/v1/ are reduced to it.
  if (apiUrl) { try { apiUrl = new URL(apiUrl).origin } catch { /* leave as is; the CLI will complain */ } }
  return { bin: resolveBin(), apiUrl, env: opts.env ?? process.env.FLAGSMITH_ENVIRONMENT, project: opts.project ?? process.env.FLAGSMITH_PROJECT }
}

/** Run the Flagsmith CLI. Never throws. { ok, out } or { ok:false, code, error }; code is 'ENOENT' (CLI missing),
 *  'ETIMEDOUT', or 'CLI'. */
export function cli(c, args, { json = true } = {}) {
  const base = []
  if (c.apiUrl) base.push('--api-url', c.apiUrl)
  if (c.project) base.push('-p', String(c.project))
  if (c.env) base.push('-e', c.env)
  const argv = [...base, ...args, ...(json && !args.includes('--jq') ? ['--json'] : [])]
  // The CLI can print "Error: ..." on stderr and still exit 0, so judge failure by both.
  const r = spawnSync(c.bin, argv, { env: cliEnv(), encoding: 'utf8', timeout: 30_000 })
  const err = (r.stderr ?? '').trim()
  if (r.error) return { ok: false, code: r.error.code ?? 'ERR', error: redact(r.error.code === 'ENOENT' ? `Flagsmith CLI not found (${c.bin})` : r.error.message) }
  if (r.status !== 0 || /^Error:/m.test(err)) return { ok: false, code: 'CLI', error: redact(err || `exit ${r.status}`).split('\n').slice(0, 3).join(' ') }
  const text = (r.stdout ?? '').trim()
  if (!json) return { ok: true, out: text }
  try { return { ok: true, out: text ? JSON.parse(text) : null } } catch { return { ok: true, out: text } }
}
export const api = (c, path, jq) => cli(c, ['api', path, ...(jq ? ['--jq', jq] : [])])

/** Read every page of a list endpoint. `itemJq` maps one item. Returns { ok, items, complete }. */
export function apiAll(c, path, itemJq, maxPages = 20) {
  const items = []
  let next = path
  for (let i = 0; i < maxPages && next; i++) {
    const r = api(c, next, `{next: (if type=="object" then .next else null end), items: [(if type=="object" and has("results") then .results else . end)[] | ${itemJq}]}`)
    if (!r.ok) return { ok: false, error: r.error, code: r.code, items, complete: false }
    if (!r.out || !Array.isArray(r.out.items)) return { ok: false, error: 'unexpected response shape', items, complete: false }
    items.push(...r.out.items)
    next = null
    if (r.out.next) { try { const u = new URL(r.out.next); next = u.pathname.replace(/^\//, '') + u.search } catch { return { ok: true, items, complete: false } } }
  }
  return { ok: true, items, complete: !next }
}

export const sha = (o) => createHash('sha256').update(JSON.stringify(o)).digest('hex').slice(0, 16)
export const sha256 = (buf) => createHash('sha256').update(buf).digest('hex')

/** True when this module is the entry script (works through symlinks and paths with spaces). */
export function isMain(metaUrl) {
  try { return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(metaUrl)) } catch { return false }
}

const SKIP = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'coverage', '.flagsmith-doctor', '.turbo'])
/** Source files under dir. Symlinks are never followed; unreadable/oversized entries are reported, not fatal. */
export function walk(dir, acc = { files: [], skipped: [] }, root = dir) {
  let names
  try { names = readdirSync(dir) } catch (e) { acc.skipped.push(`${relative(root, dir) || '.'}: unreadable (${e.code})`); return acc }
  for (const name of names) {
    if (SKIP.has(name)) continue
    const p = join(dir, name)
    let st
    try { st = lstatSync(p) } catch (e) { acc.skipped.push(`${relative(root, p)}: ${e.code}`); continue }
    if (st.isSymbolicLink()) { if (/\.(m?[jt]sx?|vue|svelte)$/.test(name)) acc.skipped.push(`${relative(root, p)}: symlink not followed`); continue }
    if (st.isDirectory()) walk(p, acc, root)
    else if (/\.(m?[jt]sx?|vue|svelte)$/.test(name)) { if (st.size < 400_000) acc.files.push(p); else acc.skipped.push(`${relative(root, p)}: larger than 400 KB`) }
  }
  return acc
}

/** For each char of JS/TS source: true when it is CODE (not inside a comment, string or template literal). Approximate:
 *  regex literals containing quotes can fool it; callers treat a miss as "not code", i.e. fail toward fewer edits. */
export function codeMask(src) {
  const m = new Uint8Array(src.length)
  let i = 0
  while (i < src.length) {
    const c = src[i], n = src[i + 1]
    if (c === '/' && n === '/') { while (i < src.length && src[i] !== '\n') i++; continue }
    if (c === '/' && n === '*') { const e = src.indexOf('*/', i + 2); i = e < 0 ? src.length : e + 2; continue }
    if (c === '"' || c === "'" || c === '`') {
      const q = c; i++
      while (i < src.length && src[i] !== q) { if (src[i] === '\\') i++; if (q !== '`' && src[i] === '\n') break; i++ }
      i++; continue
    }
    m[i] = 1; i++
  }
  return m
}

/** The balanced {...} literal that starts right after `(` at `parenIdx` (whitespace allowed). Bounded (8 KB). */
export function objectLiteralAfterParen(src, parenIdx, mask, cap = 8000) {
  let i = parenIdx + 1
  while (i < src.length && /\s/.test(src[i])) i++
  if (src[i] !== '{') return null
  let depth = 0
  for (let j = i; j < Math.min(src.length, i + cap); j++) {
    if (!mask[j]) continue
    if (src[j] === '{') depth++
    else if (src[j] === '}' && --depth === 0) return { start: i, end: j + 1, text: src.slice(i, j + 1) }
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

/** Read a source file as UTF-8 text only if it round-trips exactly (so a later write cannot corrupt other bytes). */
export function readUtf8Strict(file) {
  const buf = readFileSync(file)
  const text = buf.toString('utf8')
  return Buffer.from(text, 'utf8').equals(buf) ? { text, buf } : null
}

/** Atomic replace: write a temp file next to the target, keep the mode, rename over it. */
export function atomicWrite(file, text) {
  const mode = statSync(file).mode & 0o7777
  const tmp = join(dirname(file), `.${Date.now().toString(36)}.fdoc.tmp`)
  const fd = openSync(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, mode)
  try { writeSync(fd, text); fchmodSync(fd, mode) } finally { closeSync(fd) }
  renameSync(tmp, file)
}

/** Write inside <root>/.flagsmith-doctor/ without following symlinks: a hostile repo could point that directory or
 *  the file at something else (e.g. ~/.zshrc). Refuses symlinked directories/files and hard-linked files. */
export function safeWrite(root, name, data, { append = false } = {}) {
  const real = realpathSync(root)
  const dir = join(real, '.flagsmith-doctor')
  if (existsSync(dir)) {
    if (lstatSync(dir).isSymbolicLink() || !lstatSync(dir).isDirectory()) throw new Error('.flagsmith-doctor is a symlink or not a directory; refusing to write')
    if (!realpathSync(dir).startsWith(real)) throw new Error('.flagsmith-doctor resolves outside the repo; refusing to write')
  } else mkdirSync(dir, { mode: 0o755 })
  const file = join(dir, name)
  if (existsSync(file) && lstatSync(file).isSymbolicLink()) throw new Error(`${name} is a symlink; refusing to write`)
  // Open WITHOUT O_TRUNC: check the opened descriptor first (regular file, single link, ours), truncate only afterwards.
  const fd = openSync(file, constants.O_WRONLY | constants.O_CREAT | constants.O_NOFOLLOW | (append ? constants.O_APPEND : 0), 0o644)
  try {
    const st = fstatSync(fd)
    if (!st.isFile()) throw new Error(`${name} is not a regular file; refusing to write`)
    if (st.nlink > 1) throw new Error(`${name} has multiple hard links; refusing to write`)
    if (typeof process.getuid === 'function' && st.uid !== process.getuid()) throw new Error(`${name} is owned by another user; refusing to write`)
    if (!append) ftruncateSync(fd, 0)
    writeSync(fd, data)
  } finally { closeSync(fd) }
  return file
}

/** Last line of the audit log (for the hash chain). */
export function lastAuditLine(root) {
  try { const t = readFileSync(join(realpathSync(root), '.flagsmith-doctor/audit.jsonl'), 'utf8').trimEnd(); return t.slice(t.lastIndexOf('\n') + 1) } catch { return '' }
}

/** Ask a human on the controlling terminal (not stdin, which an agent may own). Returns the typed line, or null if no TTY. */
export function promptTty(question) {
  let fd
  try { fd = openSync('/dev/tty', constants.O_RDWR) } catch { return null }
  try {
    writeSync(fd, question)
    const buf = Buffer.alloc(256); let s = ''
    for (;;) { const n = readSync(fd, buf, 0, 1, null); if (n === 0) break; const ch = buf.toString('utf8', 0, 1); if (ch === '\n') break; s += ch; if (s.length > 200) break }
    return s.trim()
  } finally { closeSync(fd) }
}
