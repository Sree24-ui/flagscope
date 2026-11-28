// Lab server for the demo shop. DEV ONLY: it holds the Flagsmith admin token (from infra/.secrets/lab.json)
// and applies the same fixes a developer would make, so Flagscope's "Apply fix" buttons do real work.
import { createServer } from 'node:http'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { extname, join, normalize } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'

const PORT = Number(process.env.PORT ?? 5173)
const FLAGSMITH = process.env.FLAGSMITH_URL ?? 'http://127.0.0.1:8000'
const LAB_FILE = process.env.FLAGSCOPE_LAB_FILE ?? join(homedir(), '.config/flagscope/lab.json')
if (!existsSync(LAB_FILE)) { console.error(`No lab credentials at ${LAB_FILE}.\nRun: npm run lab:up   (starts self-hosted Flagsmith and seeds it)`); process.exit(1) }
try { if (!(await fetch(`${FLAGSMITH}/health`, { signal: AbortSignal.timeout(3000) })).ok) throw new Error('unhealthy') } catch { console.error(`Flagsmith is not reachable at ${FLAGSMITH}.\nRun: npm run lab:up`); process.exit(1) }
const lab = JSON.parse(readFileSync(LAB_FILE, 'utf8'))
const PUBLIC = fileURLToPath(new URL('./public/', import.meta.url))
const JOURNEY_FILE = fileURLToPath(new URL('./journeys/report.json', import.meta.url))

const BROKEN = () => ({ enableEvents: true, eventsApiUrl: `${FLAGSMITH}/`, useExperimentFlag: false, metricName: 'purchase_complete' })
let cfg = BROKEN()
const PLANTED = process.env.PLANTED_DEFECTS !== '0' // lab defects the Journey Lab is expected to find
// Pick demo identities by real bucketing: one served the variant, one served control.
const pick = async (wantControl) => {
  for (let i = 1; i < 200; i++) {
    const id = `shopper_${wantControl ? 'a' : 'b'}${String(i).padStart(3, '0')}`
    const r = await fetch(`${FLAGSMITH}/api/v1/identities/?identifier=${id}`, { headers: { 'X-Environment-Key': lab.envKey } })
    const f = (await r.json()).flags.find((x) => x.feature.name === 'checkout_flow')
    if ((f.feature_state_value === 'standard') === wantControl) return id
  }
}
const identities = { variant: await pick(false), control: await pick(true) }

const admin = async (method, path, body) => {
  let r; for (let i = 0; ; i++) { try { r = await fetch(`${FLAGSMITH}/api/v1${path}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Token ${lab.token}` }, body: body ? JSON.stringify(body) : undefined }); break } catch (e) { if (i >= 3) throw e; await new Promise((ok) => setTimeout(ok, 300)) } } // the server closes idle keep-alive sockets
  const t = await r.text(); return { status: r.status, json: t ? JSON.parse(t) : null }
}
const setVariantKey = async (key) => {
  const feat = (await admin('GET', `/projects/${lab.projectId}/features/${lab.featureId}/`)).json
  const o = feat.multivariate_options[0]
  return admin('PUT', `/projects/${lab.projectId}/features/${lab.featureId}/mv-options/${o.id}/`, { feature: lab.featureId, type: 'unicode', string_value: o.string_value, key, default_percentage_allocation: o.default_percentage_allocation })
}
const metricEvents = async () => { const m = (await admin('GET', `/environments/${lab.envKey}/experiment-metrics/`)).json; return (m.results ?? m).map((x) => x.definition.event) }

{ const r = await setVariantKey(null); if (r.status !== 200) { console.error(`Could not reset the lab variant name (Flagsmith answered ${r.status}).`); process.exit(1) } console.log('lab reset to its broken starting state (variant name unset)') } // the lab starts broken on purpose
const FIXES = {
  'events-enabled': async () => { cfg.enableEvents = true },
  'events-endpoint': async () => { cfg.eventsApiUrl = `${FLAGSMITH}/api/` },
  'events-delivery': async () => { cfg.eventsApiUrl = `${FLAGSMITH}/api/` },
  exposure: async () => { cfg.useExperimentFlag = true },
  'variant-name': async () => { const r = await setVariantKey('one_click'); if (r.status !== 200) throw new Error(`Flagsmith answered ${r.status}`) },
  'metric-names': async () => { cfg.metricName = 'purchase_completed' },
}

const send = (res, code, body, type = 'application/json') => { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; connect-src 'self' http://127.0.0.1:8000 http://localhost:8000; frame-ancestors 'none'" }); res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)) }
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.map': 'application/json', '.css': 'text/css', '.png': 'image/png' }

const ALLOWED_HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`])
createServer(async (req, res) => {
  // This server can change Flagsmith settings with the admin token, so it only answers its own origin:
  // reject unknown Host headers (DNS rebinding) and require a same-origin, custom-header POST (CSRF).
  if (!ALLOWED_HOSTS.has(req.headers.host ?? '')) return send(res, 403, { error: 'bad host' })
  if (!/^\/(?!\/)/.test(req.url ?? '')) return send(res, 400, { error: 'bad request target' })
  let url; try { url = new URL(req.url, `http://${req.headers.host}`) } catch { return send(res, 400, { error: 'bad url' }) }
  if (req.method === 'POST') {
    const origin = req.headers.origin
    if ((origin && origin !== `http://${req.headers.host}`) || req.headers['x-lab'] !== '1') return send(res, 403, { error: 'forbidden' })
  }
  try {
    if (url.pathname === '/lab/config') return send(res, 200, { ...cfg, plantedDefects: PLANTED, identities, envKey: lab.envKey, apiUrl: `${FLAGSMITH}/api/v1/`, flagsmithUrl: FLAGSMITH, metricEvents: await metricEvents() })
    if (url.pathname === '/lab/server-evidence') {
      const whr = await admin('GET', `/environments/${lab.envKey}/warehouse-connections/`); if (whr.status !== 200 || !Array.isArray(whr.json)) return send(res, 502, { error: 'warehouse lookup failed' })
      const wh = whr.json
      const events = wh[0] ? (await admin('GET', `/environments/${lab.envKey}/warehouse-connections/${wh[0].id}/events/`)).json.events : []
      return send(res, 200, { warehouseConnected: wh[0]?.status === 'connected', lastEventAt: wh[0]?.last_event_received_at ? Date.parse(wh[0].last_event_received_at) : undefined, storedEventNames: events, metricEvents: await metricEvents() })
    }
    if (url.pathname.startsWith('/lab/fix/') && req.method === 'POST') {
      const id = decodeURIComponent(url.pathname.slice(9)); if (!Object.hasOwn(FIXES, id)) return send(res, 404, { error: 'unknown fix' })
      await FIXES[id](); return send(res, 200, { ok: true, applied: id })
    }
    if (url.pathname === '/lab/reset' && req.method === 'POST') { cfg = BROKEN(); const r = await setVariantKey(null); return r.status === 200 ? send(res, 200, { ok: true }) : send(res, 502, { error: `Flagsmith answered ${r.status}` }) }
    if (url.pathname === '/lab/journeys') return existsSync(JOURNEY_FILE) ? send(res, 200, readFileSync(JOURNEY_FILE, 'utf8')) : send(res, 404, { error: 'no report yet' })
    if (url.pathname === '/favicon.ico') return send(res, 204, '')
    if (url.pathname.startsWith('/journeys/shots/')) { const f = fileURLToPath(new URL('.' + url.pathname, import.meta.url)); return existsSync(f) && statSync(f).isFile() ? send(res, 200, readFileSync(f), MIME[extname(f)] ?? 'application/octet-stream') : send(res, 404, 'nf', 'text/plain') }
    const rel = url.pathname === '/' ? 'index.html' : normalize(url.pathname).replace(/^(\.\.[/\\])+/, '')
    const file = join(PUBLIC, rel)
    if (!file.startsWith(PUBLIC) || !existsSync(file) || !statSync(file).isFile()) return send(res, 404, 'not found', 'text/plain')
    send(res, 200, readFileSync(file), MIME[extname(file)] ?? 'application/octet-stream')
  } catch (e) { console.error('request failed:', e?.message ?? e); send(res, 500, { error: 'internal error' }) }
}).listen(PORT, '127.0.0.1', () => console.log(`demo-shop on http://127.0.0.1:${PORT}  (Flagsmith: ${FLAGSMITH})`))
