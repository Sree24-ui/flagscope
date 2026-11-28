// Browser-level QA of the overlay against the real lab shop. Sequential, one Chromium. Exit code 1 if any check fails.
// Usage: node qa/overlay.qa.mjs [--json out.json]
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { launch } from '../journeys/browser.mjs'
const require = createRequire(import.meta.url)
const AXE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8')
const BASE = process.env.SHOP_URL ?? 'http://127.0.0.1:5173'
// Bucketing depends on the Flagsmith environment, so ask the lab server for an identity that really lands in the variant.
const VARIANT_ID = (await (await fetch(`${BASE}/lab/config`)).json()).identities.variant
const results = []
const rec = (area, name, ok, detail = '') => { results.push({ area, name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  [${area}] ${name}${detail ? '  — ' + detail : ''}`) }
const browser = await launch()
const fresh = async (opts = {}, url = `${BASE}/?identity=${VARIANT_ID}`) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, ...opts }); const page = await ctx.newPage()
  const errors = []; page.on('pageerror', (e) => errors.push(String(e))); page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  await page.goto(url); await page.getByTestId('lab-note').waitFor(); await page.waitForTimeout(400)
  return { ctx, page, errors }
}
const hosts = (page) => page.evaluate(() => document.querySelectorAll('[data-flagscope]').length)

// 1. mount / unmount / re-mount
{ const { ctx, page, errors } = await fresh()
  rec('overlay', 'exactly one host on load', (await hosts(page)) === 1)
  await page.evaluate(() => { window.__second = window.__mountFlagscope(window.__flagsmith, {}) })
  rec('overlay', 'second mount does not create a second host', (await hosts(page)) === 1, `hosts=${await hosts(page)}`)
  await page.evaluate(() => window.__second.destroy())
  rec('overlay', 'destroy removes the host', (await hosts(page)) === 0)
  rec('overlay', 'no page errors during mount/destroy', errors.length === 0, errors.join(' | ').slice(0, 200))
  await ctx.close() }

// 2. hostile host CSS
{ const { ctx, page } = await fresh()
  const before = await page.evaluate(() => { const r = document.querySelector('[data-flagscope]').shadowRoot; const p = r.querySelector('.fs'); const b = p.getBoundingClientRect(); return { w: b.width, fs: getComputedStyle(r.querySelector('.body')).fontSize, ff: getComputedStyle(r.querySelector('.brand')).fontFamily } })
  await page.addStyleTag({ content: 'body *{all:unset!important;color:red!important;font-size:40px!important} div,button,aside,span{display:none!important;position:static!important} body{font-family:"Comic Sans MS"!important;text-transform:uppercase!important;letter-spacing:9px!important}' })
  const after = await page.evaluate(() => { const r = document.querySelector('[data-flagscope]').shadowRoot; const p = r.querySelector('.fs'); const b = p.getBoundingClientRect(); return { w: b.width, fs: getComputedStyle(r.querySelector('.body')).fontSize, vis: getComputedStyle(p).display, tt: getComputedStyle(r.querySelector('.body')).textTransform, ls: getComputedStyle(r.querySelector('.body')).letterSpacing } })
  rec('overlay', 'panel survives hostile global CSS (display/position/all:unset)', after.vis !== 'none' && after.w > 200, JSON.stringify(after))
  rec('overlay', 'inherited host styles (text-transform, letter-spacing, font-size) do not leak in', after.tt === 'none' && after.ls === 'normal' && after.fs === before.fs, `before=${before.fs} after=${after.fs} tt=${after.tt} ls=${after.ls}`)
  await ctx.close() }

// 3. keyboard + focus
{ const { ctx, page } = await fresh({}, `${BASE}/?identity=${VARIANT_ID}&scope=on`)
  await page.evaluate(() => window.__flagscope.close())
  await page.keyboard.press('Tab'); const launcher = await page.evaluate(() => document.activeElement === document.querySelector('[data-flagscope]'))
  for (let i = 0; i < 6 && !launcher; i++) await page.keyboard.press('Tab')
  const focusInShadow = await page.evaluate(() => { const h = document.querySelector('[data-flagscope]'); return h.shadowRoot.activeElement?.getAttribute('data-act') ?? null })
  await page.evaluate(() => document.querySelector('[data-flagscope]').shadowRoot.querySelector('[data-act=open]').focus())
  await page.keyboard.press('Enter'); await page.waitForTimeout(300)
  const afterOpen = await page.evaluate(() => { const r = document.querySelector('[data-flagscope]').shadowRoot; return { open: !r.querySelector('.fs').hidden, active: r.activeElement?.getAttribute('data-act') ?? r.activeElement?.tagName ?? null, hostActive: document.activeElement?.tagName } })
  rec('a11y', 'opening with Enter moves focus into the panel', afterOpen.open && afterOpen.active !== null && afterOpen.active !== 'open', JSON.stringify(afterOpen))
  await page.keyboard.press('Escape'); await page.waitForTimeout(250)
  rec('a11y', 'Escape closes the panel', await page.evaluate(() => document.querySelector('[data-flagscope]').shadowRoot.querySelector('.fs').hidden))
  const back = await page.evaluate(() => document.querySelector('[data-flagscope]').shadowRoot.activeElement?.getAttribute('data-act') ?? null)
  rec('a11y', 'closing returns focus to the launcher', back === 'open', `active=${back}`)
  await ctx.close() }
{ const { ctx, page } = await fresh()
  await page.evaluate(() => document.querySelector('[data-flagscope]').shadowRoot.querySelector('[data-act=tab][data-id=doctor]').focus())
  await page.keyboard.press('ArrowRight'); await page.waitForTimeout(150)
  const sel = await page.evaluate(() => document.querySelector('[data-flagscope]').shadowRoot.querySelector('[role=tab][aria-selected=true]')?.dataset.id)
  rec('a11y', 'ArrowRight moves between tabs (tablist keyboard pattern)', sel === 'journeys', `selected=${sel}`)
  const roles = await page.evaluate(() => { const r = document.querySelector('[data-flagscope]').shadowRoot; const tab = r.querySelector('[role=tab][aria-selected=true]'); const pnl = r.querySelector('[role=tabpanel]'); return { panel: !!pnl, labelled: pnl?.getAttribute('aria-labelledby') === tab?.id, controls: tab?.getAttribute('aria-controls') === pnl?.id, live: !!r.querySelector('[aria-live]'), landmark: r.querySelector('aside')?.getAttribute('aria-label') } })
  rec('a11y', 'tabs are wired to a labelled tabpanel; the panel is a labelled landmark', roles.panel && roles.labelled && roles.controls && !!roles.landmark, JSON.stringify(roles))
  rec('a11y', 'status changes are announced (aria-live region)', roles.live)
  await ctx.close() }

// 4. axe-core inside the shadow root
{ const { ctx, page } = await fresh()
  await page.evaluate(AXE)
  for (const tab of ['doctor', 'flags', 'experiments', 'events', 'journeys']) {
    await page.evaluate((t) => document.querySelector('[data-flagscope]').shadowRoot.querySelector(`[data-act=tab][data-id=${t}]`).click(), tab); await page.waitForTimeout(250)
    const v = await page.evaluate(async () => { const r = await axe.run(document.querySelector('[data-flagscope]'), { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'best-practice'] }); return r.violations.map((x) => `${x.id}(${x.impact}) x${x.nodes.length}`) })
    rec('a11y', `axe-core: ${tab} tab has no violations`, v.length === 0, v.join('; ')) }
  await ctx.close() }

// 5. viewports: overflow + touch targets
for (const [w, h] of [[1440, 900], [1280, 800], [1024, 768], [768, 1024], [390, 844], [375, 667]]) {
  const { ctx, page } = await fresh({ viewport: { width: w, height: h } })
  const m = await page.evaluate(() => { const r = document.querySelector('[data-flagscope]').shadowRoot; const p = r.querySelector('.fs').getBoundingClientRect(); const bad = [...r.querySelectorAll('button,[role=tab]')].map((b) => b.getBoundingClientRect()).filter((b) => b.width > 0 && (b.width < 24 || b.height < 24)).length; const small = [...r.querySelectorAll('button,[role=tab]')].map((b) => b.getBoundingClientRect()).filter((b) => b.width > 0 && (b.width < 44 || b.height < 44)).length; return { docOverflow: document.documentElement.scrollWidth - innerWidth, panelRight: Math.round(p.right), panelLeft: Math.round(p.left), vw: innerWidth, under24: bad, under44: small, bodyOverflowX: r.querySelector('.body').scrollWidth - r.querySelector('.body').clientWidth } })
  rec('responsive', `${w}px: no page overflow, panel inside viewport`, m.docOverflow <= 0 && m.panelRight <= m.vw + 1 && m.panelLeft >= -1, JSON.stringify(m))
  rec('responsive', `${w}px: no horizontal scroll inside the panel`, m.bodyOverflowX <= 0, `overflow=${m.bodyOverflowX}`)
  rec('a11y', `${w}px: every control is at least 24x24 CSS px (WCAG 2.2 AA 2.5.8)`, m.under24 === 0, `${m.under24} below 24px, ${m.under44} below 44px`)
  await ctx.close() }

// 6. reduced motion
{ const { ctx, page } = await fresh({ reducedMotion: 'reduce' })
  const anim = await page.evaluate(() => { const r = document.querySelector('[data-flagscope]').shadowRoot; return r.getAnimations ? [...r.querySelectorAll('*')].flatMap((e) => e.getAnimations()).filter((a) => a.playState === 'running' && a.effect.getComputedTiming().duration > 20).length : -1 })
  rec('a11y', 'prefers-reduced-motion: no running animations', anim === 0, `running=${anim}`)
  await ctx.close() }

// 7. open/close leak check
{ const { ctx, page } = await fresh()
  const m0 = await page.evaluate(() => ({ heap: performance.memory.usedJSHeapSize, nodes: document.getElementsByTagName('*').length }))
  for (let i = 0; i < 150; i++) await page.evaluate(() => { const r = document.querySelector('[data-flagscope]').shadowRoot; r.querySelector('[data-act=close]')?.click(); r.querySelector('[data-act=open]')?.click() })
  await page.evaluate(() => window.gc?.())
  const m1 = await page.evaluate(() => ({ heap: performance.memory.usedJSHeapSize, nodes: document.getElementsByTagName('*').length, hosts: document.querySelectorAll('[data-flagscope]').length }))
  rec('perf', '150 open/close cycles: one host, DOM does not grow', m1.hosts === 1 && m1.nodes === m0.nodes, JSON.stringify({ m0, m1 }))
  rec('perf', '150 open/close cycles: JS heap growth < 5 MB', m1.heap - m0.heap < 5e6, `${((m1.heap - m0.heap) / 1e6).toFixed(2)} MB`)
  await ctx.close() }

await browser.close()
const fails = results.filter((r) => !r.ok)
console.log(`\n${results.length - fails.length}/${results.length} checks passed`)
const out = process.argv.includes('--json') ? process.argv[process.argv.indexOf('--json') + 1] : null
if (out) writeFileSync(out, JSON.stringify(results, null, 2))
process.exit(fails.length ? 1 : 0)
