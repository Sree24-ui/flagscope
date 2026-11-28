// Integration tests need the lab. Fail loudly instead of silently skipping.
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
const file = process.env.FLAGSCOPE_LAB_FILE ?? join(homedir(), '.config/flagscope/lab.json')
const base = process.env.FLAGSMITH_URL ?? 'http://127.0.0.1:8000'
let up = false
try { up = (await fetch(base + '/health', { signal: AbortSignal.timeout(2000) })).ok } catch {}
if (!existsSync(file) || !up) { console.error('Integration tests need the local lab (Flagsmith at ' + base + ' and ' + file + ').\nRun: npm run lab:up'); process.exit(1) }
