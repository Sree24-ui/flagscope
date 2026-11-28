// Synthetic Journey Lab: scripted personas drive the real lab shop in Chromium, per variation.
// Output: journeys/report.json (+ screenshots and traces for failures). Synthetic users only: this
// is pre-launch QA and says nothing about real conversion rates.
import { devices } from 'playwright'
import { launch } from './browser.mjs'
import { mkdirSync, writeFileSync, rmSync } from 'node:fs'

const BASE = process.env.SHOP_URL ?? 'http://127.0.0.1:5173'
const OUT = new URL('./', import.meta.url)
const SHOTS = new URL('./shots/', import.meta.url)
const arg = (n) => (process.argv.includes(`--${n}`) ? process.argv[process.argv.indexOf(`--${n}`) + 1] : null)
const only = arg('only') // e.g. mobile:one_click (does not touch the other results)
const withForced = process.argv.includes('--forced') // also run each persona with the variant FORCED locally (a test override, not Flagsmith)
const sendEvents = process.argv.includes('--send-events') // default: journeys send NO conversion events to Flagsmith
if (!only) rmSync(SHOTS, { recursive: true, force: true })
mkdirSync(SHOTS, { recursive: true })

let cfg
try { cfg = await (await fetch(`${BASE}/lab/config`)).json() } catch { console.error(`The lab shop is not running at ${BASE}.\nStart it in another terminal:  npm run demo   (needs: npm run lab:up)`); process.exit(2) }
const VARIANTS = [{ name: 'standard', identity: cfg.identities.control, force: null }, { name: 'one_click', identity: cfg.identities.variant, force: null }]
if (withForced) VARIANTS.push({ name: 'standard', identity: cfg.identities.variant, force: 'standard' }, { name: 'one_click', identity: cfg.identities.control, force: 'one_click' })
const PERSONAS = [
  { id: 'first-time', label: 'First-time visitor', ctx: { viewport: { width: 1280, height: 800 } } },
  { id: 'returning', label: 'Returning customer', ctx: { viewport: { width: 1280, height: 800 } }, reload: true },
  { id: 'impatient', label: 'Impatient (double-click)', ctx: { viewport: { width: 1280, height: 800 } }, doubleClick: true },
  { id: 'mobile', label: 'Mobile (390×844, touch)', ctx: { ...devices['iPhone 13'] } },
  { id: 'a11y', label: 'Keyboard + screen reader', ctx: { viewport: { width: 1280, height: 800 } }, keyboard: true },
]

async function runCell(browser, persona, variant) {
  const first = await runCellOnce(browser, persona, variant)
  if (first.status === 'pass') return first
  const second = await runCellOnce(browser, persona, variant)
  return second.status === 'pass' ? { ...second, retried: true } : { ...second, attempts: 2 } // fail only if it fails twice
}
async function runCellOnce(browser, persona, variant) {
  const steps = []
  const step = async (name, fn) => {
    const t0 = Date.now()
    try { await fn(); steps.push({ name, ok: true, ms: Date.now() - t0 }) }
    catch (e) { steps.push({ name, ok: false, ms: Date.now() - t0 }); throw e }
  }
  const context = await browser.newContext(persona.ctx)
  await context.tracing.start({ screenshots: true, snapshots: false })
  const page = await context.newPage()
  page.setDefaultTimeout(8000) // generous: the machine may be under memory pressure; a real defect still fails, just later
  const t0 = Date.now()
  let failure = null
  try {
    await step('Open checkout', async () => { await page.goto(`${BASE}/?identity=${variant.identity}&scope=off${sendEvents ? '' : '&events=off'}${variant.force ? `&force=${variant.force}` : ''}`); await page.getByTestId('lab-note').waitFor() })
    let assignment = 'natural'
    await step(`Served variant is ${variant.name}`, async () => { const pay = page.getByTestId('pay'); const v = await pay.getAttribute('data-variant'); assignment = await pay.getAttribute('data-assignment'); if (v !== variant.name) throw new Error(`expected ${variant.name}, page shows ${v}`); if (assignment !== (variant.force ? 'forced' : 'natural')) throw new Error(`assignment mismatch: expected ${variant.force ? 'forced' : 'natural'}, page says ${assignment}`) })
    if (persona.reload) await step('Reload (returning visit)', async () => { await page.reload(); await page.getByTestId('lab-note').waitFor() })
    if (persona.keyboard) {
      await step('Find pay button by role and accessible name', async () => { try { await page.getByRole('button', { name: /pay|buy|continue/i }).waitFor() } catch { const found = await page.getByRole('button').evaluateAll((els) => els.map((e) => JSON.stringify((e.getAttribute('aria-label') ?? e.textContent ?? '').trim()))); throw new Error(`No button has an accessible name matching pay/buy/continue. Buttons found: ${found.join(', ') || 'none'} (empty name = icon-only button)`) } })
      await step('Reach it with the keyboard and press Enter', async () => { for (let i = 0; i < 12; i++) { await page.keyboard.press('Tab'); if (await page.evaluate(() => document.activeElement?.id === 'pay')) break } await page.keyboard.press('Enter') })
    } else if (persona.doubleClick) {
      await step('Double-click pay', async () => { await page.getByTestId('pay').dblclick() })
    } else {
      await step('Tap/click pay', async () => { await page.getByTestId('pay').click() })
    }
    await step('Order confirmation appears', async () => { await page.getByTestId('done').waitFor() })
    if (persona.doubleClick) await step('Exactly one order placed', async () => { const n = Number(await page.locator('#app').getAttribute('data-orders') ?? 0); if (n !== 1) throw new Error(`${n} orders placed`) })
  } catch (e) { {
    const lines = String(e.message ?? e).split('\n').map((l) => l.trim()).filter(Boolean)
    const cause = lines.find((l) => /intercepts pointer events|not visible|not enabled|expected .* page shows|confirmations/i.test(l))
    failure = [lines[0], cause && cause !== lines[0] ? cause.replace(/^-\s*/, '') : null].filter(Boolean).join(' — ')
  } }
  const ms = Date.now() - t0
  const base = `${persona.id}-${variant.name}${variant.force ? '-forced' : ''}`
  const cell = { persona: persona.label, personaId: persona.id, variant: variant.name, assignment: variant.force ? 'forced' : 'natural', status: failure ? 'fail' : 'pass', ms, steps }
  if (failure) {
    cell.reason = failure
    cell.screenshot = `/journeys/shots/${base}.png`
    cell.trace = `journeys/shots/${base}.trace.zip`
    cell.reproduce = `npm run journeys -- --only ${persona.id}:${variant.name}${variant.force ? ' --forced' : ''}`
    await page.screenshot({ path: new URL(`${base}.png`, SHOTS).pathname })
    await context.tracing.stop({ path: new URL(`${base}.trace.zip`, SHOTS).pathname })
  } else await context.tracing.stop()
  await context.close()
  return cell
}

const browser = await launch()
const cells = []
for (const p of PERSONAS) for (const v of VARIANTS) {
  if (only && only !== `${p.id}:${v.name}`) continue
  if (v.force && !withForced) continue
  const c = await runCell(browser, p, v)
  cells.push(c)
  console.log(`${c.status === 'pass' ? 'PASS' : 'FAIL'}  ${p.id.padEnd(10)} x ${v.name.padEnd(9)} ${c.assignment.padEnd(7)} ${String(c.ms).padStart(5)} ms${c.reason ? '  ' + c.reason : ''}`)
}
await browser.close()
const report = { generatedAt: new Date().toISOString(), synthetic: true, eventsSent: sendEvents, partial: !!only, note: `Scripted personas against a lab app. Not real users; no conversion claims. ${sendEvents ? 'Conversion events WERE sent to the lab warehouse (--send-events).' : 'No conversion events were sent.'} "forced" cells use a local override, not a Flagsmith evaluation.`, cells }
writeFileSync(new URL(only ? 'report.only.json' : 'report.json', OUT), JSON.stringify(report, null, 2))
const failed = cells.filter((c) => c.status === 'fail').length
console.log(`\n${cells.length - failed}/${cells.length} passed. Report: apps/demo-shop/journeys/${only ? 'report.only.json (partial; report.json untouched)' : 'report.json'}`)
console.log(`Events sent to Flagsmith: ${sendEvents ? 'yes (--send-events)' : 'none'}. Synthetic personas: results are QA outcomes, not conversion evidence.`)
