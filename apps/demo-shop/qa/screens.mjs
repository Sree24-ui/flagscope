// Captures review screenshots of the REAL overlay on the REAL lab shop (sequential, one Chromium).
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { launch } from '../journeys/browser.mjs'
const BASE = process.env.SHOP_URL ?? 'http://127.0.0.1:5173'
// Bucketing depends on the Flagsmith environment, so ask the lab server for an identity that really lands in the variant.
const VARIANT_ID = (await (await fetch(`${BASE}/lab/config`)).json()).identities.variant
const OUT = fileURLToPath(new URL('../../../docs/qa/screens/', import.meta.url)); mkdirSync(OUT, { recursive: true })
await fetch(`${BASE}/lab/reset`, { method: 'POST', headers: { 'X-Lab': '1' } })
const b = await launch()
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const sh = (p, s) => p.locator(s)
async function session(w, h, name, steps) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, hasTouch: w < 800, deviceScaleFactor: 1 }); const p = await ctx.newPage()
  await p.goto(`${BASE}/?identity=${VARIANT_ID}`); await p.getByTestId('lab-note').waitFor(); await sleep(500)
  await steps(p); await ctx.close()
}
const pay = (p) => p.evaluate(() => document.getElementById('pay').click()).then(() => sleep(2200))
const tab = (p, id) => sh(p, `[data-act=tab][data-id=${id}]`).click().then(() => sleep(500))
// desktop sequence
await session(1440, 900, 'desktop', async (p) => {
  await pay(p); await p.screenshot({ path: join(OUT, '01-doctor-broken-1440.png') })
  await sh(p, '[data-act=toggle][data-id=exposure]').click(); await sleep(300); await p.screenshot({ path: join(OUT, '02-doctor-expanded-1440.png') })
  for (const id of ['exposure', 'variant-name', 'events-endpoint', 'metric-names']) { const tg = sh(p, `[data-act=toggle][data-id=${id}]`); if (await tg.count()) { if ((await tg.getAttribute('aria-expanded')) !== 'true') { await tg.click(); await sleep(200) } const fx = sh(p, `[data-act=fix][data-id=${id}]`); if (await fx.count()) { await fx.click(); await sleep(4500) } } }
  await p.screenshot({ path: join(OUT, '03-doctor-fixed-1440.png') })
  for (const t of ['flags', 'experiments', 'events', 'journeys']) { await tab(p, t); await p.screenshot({ path: join(OUT, `04-${t}-1440.png`) }) }
})
await fetch(`${BASE}/lab/reset`, { method: 'POST', headers: { 'X-Lab': '1' } })
for (const [w, h] of [[1280, 800], [1024, 768], [768, 1024], [390, 844], [375, 667]]) await session(w, h, 'r', async (p) => { await pay(p); await p.screenshot({ path: join(OUT, `05-doctor-${w}.png`) }); if (w <= 768) { await tab(p, 'journeys'); await p.screenshot({ path: join(OUT, `06-journeys-${w}.png`) }) } })
await b.close(); console.log('screens written to docs/qa/screens')
