// Measures real performance of the overlay in Chromium (CDP). Sequential, one browser. Writes docs/qa/perf.json.
// Numbers are from THIS machine (M1 MacBook Air, 8 GB, heavy swap): treat them as relative, not as benchmarks.
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { launch } from '../journeys/browser.mjs'
const BASE = process.env.SHOP_URL ?? 'http://127.0.0.1:5173'
const ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const med = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)]
const p95 = (a) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * 0.95))]
const r1 = (n) => Math.round(n * 10) / 10
const VARIANT = (await (await fetch(`${BASE}/lab/config`)).json()).identities.variant
const b = await launch()
const size = (p) => { const buf = readFileSync(ROOT + p); return { bytes: buf.length, gzip: gzipSync(buf).length } }
const out = { machine: 'M1 MacBook Air 8 GB (swap heavily used): relative numbers only', bundle: { 'flagscope dist/index.js (+chunks, unminified ESM)': size('packages/flagscope/dist/index.js'), 'lab app public/app.js (app + SDK 12.6.0 + flagscope, unminified)': size('apps/demo-shop/public/app.js') } }
const runs = []
for (let i = 0; i < 5; i++) {
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } }); const p = await ctx.newPage()
  const cdp = await ctx.newCDPSession(p); await cdp.send('Performance.enable')
  await p.goto(`${BASE}/?identity=${VARIANT}`, { waitUntil: 'load' }); await p.getByTestId('lab-note').waitFor()
  await p.evaluate(() => document.getElementById('pay').click()); await p.waitForTimeout(2500)
  const nav = await p.evaluate(() => { const n = performance.getEntriesByType('navigation')[0]; return { dcl: n.domContentLoadedEventEnd, load: n.loadEventEnd, mounted: performance.getEntriesByName('flagscope-mounted')[0]?.startTime } })
  const mount = await p.evaluate(() => { const t = [], o = []; for (let i = 0; i < 20; i++) { const t0 = performance.now(); const h = window.__mountFlagscope(window.__flagsmith, {}); t.push(performance.now() - t0); const t1 = performance.now(); h.open(); o.push(performance.now() - t1); h.destroy?.() } return { t, o } })
  await p.evaluate(() => window.__mountFlagscope(window.__flagsmith, { startOpen: true })) // leave one overlay mounted
  const doctor = await p.evaluate(() => { const s = window.__flagscope.snapshot(); const t = []; for (let i = 0; i < 300; i++) { const t0 = performance.now(); window.__diagnose(s); t.push(performance.now() - t0) } return t })
  const m0 = (await cdp.send('Performance.getMetrics')).metrics.reduce((o, x) => ({ ...o, [x.name]: x.value }), {})
  for (let i = 0; i < 200; i++) await p.evaluate(() => { const r = document.querySelector('[data-flagscope]').shadowRoot; r.querySelector('[data-act=close]')?.click(); r.querySelector('[data-act=open]')?.click() })
  await cdp.send('HeapProfiler.collectGarbage').catch(() => {})
  const m1 = (await cdp.send('Performance.getMetrics')).metrics.reduce((o, x) => ({ ...o, [x.name]: x.value }), {})
  runs.push({ dcl: nav.dcl, load: nav.load, mountedAt: nav.mounted, mountMs: med(mount.t), openMs: med(mount.o), doctorMed: med(doctor), doctorP95: p95(doctor), heapMB: m0.JSHeapUsedSize / 1e6, heapAfterMB: m1.JSHeapUsedSize / 1e6, nodes: m1.Nodes, listeners: m1.JSEventListeners })
  await ctx.close()
}
const col = (k) => runs.map((r) => r[k])
out.runs = runs.length
out.results = { 'DOMContentLoaded (ms)': r1(med(col('dcl'))), 'load event (ms)': r1(med(col('load'))), 'overlay mounted at (ms since navigation start)': r1(med(col('mountedAt'))), 'mountFlagscope() call, panel closed (ms, median of 20 x 5 runs; timer resolution 0.1 ms)': r1(med(col('mountMs'))), 'open() = first full render of the Doctor tab (ms, same sample)': r1(med(col('openMs'))), 'Doctor diagnose() on a live snapshot (ms, median / p95 of 300 x 5 runs)': `${Math.round(med(col('doctorMed')) * 1000) / 1000} / ${Math.round(med(col('doctorP95')) * 1000) / 1000}`, 'JS heap after load + one purchase (MB)': r1(med(col('heapMB'))), 'JS heap after 200 open/close cycles (MB)': r1(med(col('heapAfterMB'))), 'DOM nodes after cycles': med(col('nodes')), 'JS event listeners after cycles': med(col('listeners')) }
await b.close()
writeFileSync(ROOT + 'docs/qa/perf.json', JSON.stringify(out, null, 2)); console.log(JSON.stringify(out, null, 2))
