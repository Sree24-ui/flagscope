// Synthetic Journey Lab: scripted personas drive the real lab shop in Chromium, per variation.
// Output: journeys/report.json (+ screenshots and traces for failures). Synthetic users only: this
// is pre-launch QA and says nothing about real conversion rates.
import { chromium, devices } from 'playwright'
import { mkdirSync, writeFileSync, rmSync } from 'node:fs'

const BASE = process.env.SHOP_URL ?? 'http://127.0.0.1:5173'
const OUT = new URL('./', import.meta.url)
const SHOTS = new URL('./shots/', import.meta.url)
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : null // e.g. mobile:one_click
rmSync(SHOTS, { recursive: true, force: true }); mkdirSync(SHOTS, { recursive: true })

const cfg = await (await fetch(`${BASE}/lab/config`)).json()
const VARIANTS = [{ name: 'standard', identity: cfg.identities.control }, { name: 'one_click', identity: cfg.identities.variant }]
const PERSONAS = [
  { id: 'first-time', label: 'First-time visitor', ctx: { viewport: { width: 1280, height: 800 } } },
  { id: 'returning', label: 'Returning customer', ctx: { viewport: { width: 1280, height: 800 } }, reload: true },
  { id: 'impatient', label: 'Impatient (double-click)', ctx: { viewport: { width: 1280, height: 800 } }, doubleClick: true },
  { id: 'mobile', label: 'Mobile (390×844, touch)', ctx: { ...devices['iPhone 13'] } },
  { id: 'a11y', label: 'Keyboard + screen reader', ctx: { viewport: { width: 1280, height: 800 } }, keyboard: true },
]

async function runCell(browser, persona, variant) {
  const steps = []
  const step = async (name, fn) => {
    const t0 = Date.now()
    try { await fn(); steps.push({ name, ok: true, ms: Date.now() - t0 }) }
    catch (e) { steps.push({ name, ok: false, ms: Date.now() - t0 }); throw e }
  }
  const context = await browser.newContext(persona.ctx)
  await context.tracing.start({ screenshots: true, snapshots: false })
  const page = await context.newPage()
  page.setDefaultTimeout(3000)
  const t0 = Date.now()
  let failure = null
  try {
    await step('Open checkout', async () => { await page.goto(`${BASE}/?identity=${variant.identity}&scope=off`); await page.getByTestId('lab-note').waitFor() })
    await step(`Served variant is ${variant.name}`, async () => { const v = await page.getByTestId('pay').getAttribute('data-variant'); if (v !== variant.name) throw new Error(`expected ${variant.name}, page shows ${v}`) })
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
    if (persona.doubleClick) await step('Exactly one order placed', async () => { const n = await page.getByTestId('done').count(); if (n !== 1) throw new Error(`${n} confirmations`) })
  } catch (e) { {
    const lines = String(e.message ?? e).split('\n').map((l) => l.trim()).filter(Boolean)
    const cause = lines.find((l) => /intercepts pointer events|not visible|not enabled|expected .* page shows|confirmations/i.test(l))
    failure = [lines[0], cause && cause !== lines[0] ? cause.replace(/^-\s*/, '') : null].filter(Boolean).join(' — ')
  } }
  const ms = Date.now() - t0
  const base = `${persona.id}-${variant.name}`
  const cell = { persona: persona.label, personaId: persona.id, variant: variant.name, assignment: 'natural', status: failure ? 'fail' : 'pass', ms, steps }
  if (failure) {
    cell.reason = failure
    cell.screenshot = `/journeys/shots/${base}.png`
    cell.trace = `journeys/shots/${base}.trace.zip`
    cell.reproduce = `npm run journeys -w demo-shop -- --only ${persona.id}:${variant.name}`
    await page.screenshot({ path: new URL(`${base}.png`, SHOTS).pathname })
    await context.tracing.stop({ path: new URL(`${base}.trace.zip`, SHOTS).pathname })
  } else await context.tracing.stop()
  await context.close()
  return cell
}

// Normal path: `npx playwright install chromium`. Fallback for offline/shared machines: reuse any Chromium already in the
// Playwright cache (override with PW_CHROMIUM=/path/to/chrome).
import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
function cachedChromium() {
  if (process.env.PW_CHROMIUM) return process.env.PW_CHROMIUM
  const root = join(homedir(), 'Library/Caches/ms-playwright')
  if (!existsSync(root)) return undefined
  for (const d of readdirSync(root).filter((x) => /^chromium-\d+$/.test(x)).sort().reverse()) {
    const p = join(root, d, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing')
    if (existsSync(p)) return p
  }
}
let browser
try { browser = await chromium.launch() } catch { const exe = cachedChromium(); if (!exe) throw new Error('No Chromium found. Run: npx playwright install chromium'); console.log('Using cached Chromium:', exe); browser = await chromium.launch({ executablePath: exe }) }
const cells = []
for (const p of PERSONAS) for (const v of VARIANTS) {
  if (only && only !== `${p.id}:${v.name}`) continue
  const c = await runCell(browser, p, v)
  cells.push(c)
  console.log(`${c.status === 'pass' ? 'PASS' : 'FAIL'}  ${p.id.padEnd(10)} x ${v.name.padEnd(9)} ${String(c.ms).padStart(5)} ms${c.reason ? '  ' + c.reason : ''}`)
}
await browser.close()
const report = { generatedAt: new Date().toISOString(), synthetic: true, note: 'Scripted personas against a lab app. Not real users; no conversion claims.', cells }
writeFileSync(new URL('report.json', OUT), JSON.stringify(report, null, 2))
const failed = cells.filter((c) => c.status === 'fail').length
console.log(`\n${cells.length - failed}/${cells.length} passed. Report: apps/demo-shop/journeys/report.json`)
