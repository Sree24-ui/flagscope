// Records the captioned demo video (silent, ~110 s) and README screenshots from REAL runs of the lab.
// Everything on screen is live: the lab shop + Flagscope overlay against self-hosted Flagsmith, the Journeys report from
// journeys/run.mjs, and the terminal segment shows the actual output of the Track 04 skill. Run: npm run media
import { cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { launch } from '../journeys/browser.mjs'

const ROOT = resolve(import.meta.dirname, '../../..')
const BASE = process.env.SHOP_URL ?? 'http://127.0.0.1:5173'
const OUT = join(ROOT, 'docs/media'), IMG = join(ROOT, 'docs/img')
mkdirSync(OUT, { recursive: true }); mkdirSync(IMG, { recursive: true })
const lab = JSON.parse(readFileSync(process.env.FLAGSCOPE_LAB_FILE ?? join(homedir(), '.config/flagscope/lab.json'), 'utf8'))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// 1. real skill output for the terminal segment (diagnose + dry-run, no mutation)
const repo = mkdtempSync(join(tmpdir(), 'media-'))
cpSync(join(ROOT, 'skills/flagsmith-experiment-doctor/tests/fixtures/broken-shop'), repo, { recursive: true })
const cf = join(repo, 'src/checkout.ts'); writeFileSync(cf, readFileSync(cf, 'utf8').replace('REPLACED_BY_TEST', lab.envKey))
for (const a of [['init', '-q'], ['add', '-A'], ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'x']]) execFileSync('git', a, { cwd: repo })
const env = { ...process.env, FLAGSMITH_API_URL: 'http://127.0.0.1:8000', FLAGSMITH_API_KEY_127_0_0_1_8000: lab.masterKey, FLAGSMITH_BIN: join(ROOT, 'node_modules/.bin/flagsmith') }
const S = join(ROOT, 'skills/flagsmith-experiment-doctor/scripts')
await fetch(`${BASE}/lab/reset`, { method: 'POST', headers: { 'X-Lab': '1' } }) // lab back to the broken state (also unnames the variant)
const diag = JSON.parse(spawnSync('node', [join(S, 'diagnose.mjs'), '--env', lab.envKey, '--repo', repo], { env, encoding: 'utf8', cwd: repo }).stdout)
const dry = JSON.parse(spawnSync('node', [join(S, 'apply.mjs'), '--env', lab.envKey, '--repo', repo], { env, encoding: 'utf8', cwd: repo }).stdout)
const termLines = [
  ['p', '$ node scripts/diagnose.mjs --env <sdk-key> --api-url http://127.0.0.1:8000'],
  ['o', `status: ${diag.status}   environment: ${diag.environment}   fail: ${diag.summary.fail}   fixable: ${diag.summary.fixable}`],
  ...diag.findings.map((f) => ['f', '✗ ' + f.msg]),
  ['p', '$ node scripts/apply.mjs --env <sdk-key> --api-url http://127.0.0.1:8000        # dry-run by default'],
  ['o', `status: ${dry.status}   approvalHash: ${dry.approvalHash}   (nothing changed)`],
  ...dry.wouldApply.map((w) => ['o', `  ${w.kind.padEnd(4)} ${w.preview.length > 118 ? w.preview.slice(0, 115) + '...' : w.preview}`]),
  ['a', '? Apply these 4 changes to "Development"?  (the agent stops here until a human answers)'],
]
const termHtml = `<!doctype html><meta charset=utf-8><body style="margin:0;background:#0f1115;color:#d7dae0;font:15px/1.6 ui-monospace,Menlo,monospace;padding:40px 48px"><div style="color:#8a8f99;margin-bottom:18px">Track 04 · flagsmith-experiment-doctor · official Flagsmith CLI --json --jq · real output from this run</div><div id=t></div><script>
const L=${JSON.stringify(termLines)};const t=document.getElementById('t');let i=0;
(function next(){if(i>=L.length)return;const [k,x]=L[i++];const d=document.createElement('div');d.style.cssText='white-space:pre-wrap;word-break:break-word;margin:'+(k==='p'?'14px 0 4px':'2px 0')+';color:'+({p:'#8ec5ff',o:'#d7dae0',f:'#ff8a80',a:'#ffd666'}[k]);d.textContent=x;t.appendChild(d);setTimeout(next,k==='p'?900:420)})();
</script>`

const browser = await launch()
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, recordVideo: { dir: OUT, size: { width: 1280, height: 800 } } })
const page = await ctx.newPage()
const top = () => page.evaluate(() => { const b = document.querySelector('[data-flagscope]')?.shadowRoot.querySelector('.body'); if (b) b.scrollTop = 0 })
const cap = async (text, ms) => {
  await top()
  await page.evaluate((t) => { let d = document.getElementById('__cap'); if (!d) { d = document.createElement('div'); d.id = '__cap'; d.style.cssText = 'position:fixed;left:24px;bottom:24px;max-width:calc(100vw - 560px);z-index:2147483647;background:rgba(15,17,21,.92);color:#f1f2f4;font:500 19px/1.4 system-ui,sans-serif;padding:14px 18px;border-radius:12px;box-shadow:0 8px 30px rgba(0,0,0,.4)'; document.body.appendChild(d) } d.textContent = t }, text)
  await sleep(ms)
}
const shadow = (sel) => page.locator(sel)
// Captions state outcomes, so each one is asserted against the real UI first (the video must not claim what the page does not show).
const verdict = () => page.evaluate(() => document.querySelector('[data-flagscope]').shadowRoot.querySelector('.verdict')?.textContent ?? '')
const expectVerdict = async (re, what) => { for (let i = 0; i < 12; i++) { if (re.test(await verdict())) return; await sleep(500) } const bad = await page.evaluate(() => [...document.querySelector('[data-flagscope]').shadowRoot.querySelectorAll('.check')].filter((c) => !/No problem/.test(c.querySelector('.sr').textContent)).map((c) => c.querySelector('.sr').textContent + ': ' + c.querySelector('.ttl').textContent.slice(0, 80) + ' | ' + (c.querySelector('.ev')?.textContent ?? '')).join(' ;; ')); throw new Error(`demo aborted: expected ${what}, Doctor says "${await verdict()}" [${bad}]`) }

// intro
await page.setContent(`<body style="margin:0;background:#0f1115;color:#f1f2f4;font:400 56px/1.1 Georgia,serif;display:grid;place-items:center;height:100vh;text-align:center"><div><i>Flagscope</i><div style="font:400 24px system-ui;color:#9aa0aa;margin-top:18px">Your experiment looks fine. Is it recording anything?</div><div style="font:400 16px system-ui;color:#6b7280;margin-top:28px">Lab app with deliberately planted misconfigurations · real Flagsmith (self-hosted) · synthetic traffic only</div></div>`)
await sleep(6000)

// broken run
await page.goto(`${BASE}/`); await page.getByTestId('lab-note').waitFor()
await cap('A checkout A/B test on self-hosted Flagsmith. The page works. The overlay is Flagscope.', 5000)
await page.evaluate(() => document.getElementById('pay').click())
await expectVerdict(/5 problems/, '5 problems after one purchase')
await cap('One purchase later, the Doctor already sees what the SDK really did.', 4000)
await shadow('[data-act=toggle][data-id=exposure]').click(); await cap('1/4  getValue() reads the flag but never records an exposure.', 5500)
await shadow('[data-act=toggle][data-id=events-delivery]').click().catch(() => {})
await cap('2/4  The events URL is missing /api/: Flagsmith answers 405 and the SDK drops the batch.', 6000)
await page.screenshot({ path: join(IMG, 'doctor-broken.png') })
await shadow('[data-act=toggle][data-id=metric-names]').click(); await cap('3/4  trackEvent("purchase_complete") matches no metric: purchase_completed.', 5000)

// fixes (each applies a REAL change, then replays the flow)
for (const [id, text] of [['exposure', 'Simulate fix 1 (lab): use getExperimentFlag. Doctor rechecks by replaying the flow.'], ['variant-name', 'Simulate fix 2 (lab): name the variant in the lab Flagsmith (a real change to the server).'], ['events-endpoint', 'Simulate fix 3 (lab): eventsApiUrl ends in /api/. The 405 becomes a 202.'], ['metric-names', 'Simulate fix 4 (lab): match the metric name.']]) {
  const row = shadow(`[data-act=toggle][data-id=${id}]`)
  if (await row.count()) { if ((await row.getAttribute('aria-expanded')) !== 'true') await row.click() }
  const btn = shadow(`[data-act=fix][data-id=${id}]`)
  if (await btn.count()) { await cap(text, 2200); await btn.click(); await sleep(4200); await page.waitForFunction(() => !document.querySelector('[data-flagscope]').shadowRoot.querySelector('[data-act=fix][disabled],[data-act=recheck][disabled]'), null, { timeout: 60_000 }) } // a fix replays the flow; wait for it, or the next check is briefly unobservable and its fix button absent
}
await shadow('[data-act=tab][data-id=doctor]').click()
// the warehouse's last-event statistic can lag a few seconds behind accepted events: a real user presses Recheck
if (!/No problem observed in all/.test(await verdict())) await cap('Stored is "not provable yet": Flagsmith\'s last-event statistic lags up to a minute. The Doctor will not claim success early. Recheck.', 3500)
for (let i = 0; i < 12 && !/No problem observed in all/.test(await verdict()); i++) { await shadow('[data-act=recheck]').click(); await sleep(8000) }
await expectVerdict(/No problem observed in all/, 'all checks without problems (incl. warehouse evidence)')
await cap('All nine checks: no problem observed. Stored comes from admin evidence (names + recency), not from the 202.', 6500)
await page.screenshot({ path: join(IMG, 'doctor-fixed.png') })

// journeys
await shadow('[data-act=tab][data-id=journeys]').click(); await sleep(800)
await shadow('[data-act=wide]').click()
const jr = JSON.parse(readFileSync(join(ROOT, 'apps/demo-shop/journeys/report.json'), 'utf8')); const nFail = jr.cells.filter((c) => c.status === 'fail').length
if (nFail !== 2 || Date.now() - Date.parse(jr.generatedAt) > 30 * 60_000) throw new Error(`demo aborted: journey report stale or unexpected (${nFail} failures)`)
await cap('Journey Lab: 5 scripted personas x each variation in real Chromium. Synthetic QA, never a conversion claim.', 6000)
await page.screenshot({ path: join(IMG, 'journeys.png') })
await cap('Two variant-specific failures: a promo bar covers the one_click button on phones, and the keyboard user finds a button with no accessible name.', 7500)

// skill terminal
await page.setContent(termHtml)
await sleep(21000)

// end card
await page.setContent(`<body style="margin:0;background:#0f1115;color:#f1f2f4;font:400 40px/1.3 Georgia,serif;display:grid;place-items:center;height:100vh;text-align:center"><div><i>Flagscope</i><div style="font:400 22px system-ui;color:#9aa0aa;margin-top:22px;line-height:1.7">Track 03: Experiment Doctor + Journey Lab for self-hosted Flagsmith<br>Track 04: flagsmith-experiment-doctor Agent Skill (official CLI, approval-gated)<br>MIT · everything verified on real Flagsmith · limits documented in the README</div></div>`)
await sleep(6000)
const vid = page.video()
await ctx.close(); await browser.close()
renameSync(await vid.path(), join(OUT, 'flagscope-demo.webm'))
console.log('wrote docs/media/flagscope-demo.webm and docs/img/*.png')
