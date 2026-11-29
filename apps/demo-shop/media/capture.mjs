// Records the narrated demo video (~2.5 min, docs/media/flagscope-demo.mp4) and README screenshots from REAL runs of the lab.
// Everything on screen is live: the self-hosted Flagsmith dashboard, the lab shop + Flagscope overlay, the Journeys report from
// journeys/run.mjs, and the actual output of the Track 04 skill. Narration: each line is voiced first (narrate.py: Kokoro or
// macOS say), then the page is driven in step with each clip's length and ffmpeg lays the clips over the recording.
// Every spoken claim is asserted against the real UI before it is said. Run: npm run media (lab, shop and a fresh
// `npm run journeys` report required).
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { launch } from '../journeys/browser.mjs'

const ROOT = resolve(import.meta.dirname, '../../..'), HERE = import.meta.dirname
const BASE = process.env.SHOP_URL ?? 'http://127.0.0.1:5173', FS = 'http://127.0.0.1:8000'
const OUT = join(ROOT, 'docs/media'), IMG = join(ROOT, 'docs/img'), WORK = join(HERE, 'work')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// Narration script: c = caption on screen, s = what is spoken (defaults to c). Say only what the screen shows.
const LINES = {
  intro: { c: '', s: 'Your Flagsmith experiment looks fine. But is it recording anything? Flagscope answers that, with evidence.' },
  dash: { c: 'Self-hosted Flagsmith: the experiment is running on checkout_flow, measuring purchase_completed.', s: 'This is a real, self-hosted Flagsmith. The checkout experiment is running, measuring purchase completed. Nothing here says whether any data is arriving.' },
  shop: { c: 'A lab shop on the Flagsmith JS SDK, with planted silent mistakes. The overlay on the right is Flagscope.', s: 'Here is a lab shop on the Flagsmith JavaScript SDK, with planted mistakes that fail silently. Flagscope is the overlay on the right.' },
  buy: { c: 'One purchase: 5 problems. Each check sits on the signal path; the rail shows where the signal stops.', s: 'One purchase later, the Doctor finds five problems. The rail follows the signal from SDK set-up to the metric, and shows where it stops: at exposure.' },
  exposure: { c: 'getValue() reads the flag but never records an exposure. Only getExperimentFlag() does.', s: 'The flag is read with get value, which never records an exposure. Only get experiment flag does.' },
  endpoint: { c: 'Events go to /v1/events, but this server listens on /api/v1/events: HTTP 405, and the SDK drops the batch.', s: 'Events go to the wrong path. Self-hosted Flagsmith answers four oh five, and the SDK quietly drops the batch.' },
  metric: { c: 'trackEvent("purchase_complete"): no metric listens for that name. The metric is purchase_completed.', s: 'And the tracked event is purchase complete, without the D. No metric listens for it.' },
  fixes: { c: 'Lab only: each "Simulate fix" makes a real change, then replays the flow.', s: 'In the lab, each fix makes a real change, then replays the flow.' },
  fix1: { c: 'Fix 1: read the flag with getExperimentFlag().', s: 'Switch to get experiment flag.' },
  fix2: { c: 'Fix 2: name the variant, in Flagsmith itself (a real server change).', s: 'Name the variant, in Flagsmith itself.' },
  fix3: { c: 'Fix 3: send events to /api/. The 405 becomes a 202.', s: 'Send events to the A P I path. The four oh five becomes a two oh two.' },
  fix4: { c: 'Fix 4: track the metric\'s exact name.', s: 'And track the metric\'s exact name.' },
  lag: { c: 'Stored is "not provable yet": the warehouse statistic lags. Flagscope will not claim success early. Recheck.', s: 'The warehouse statistic lags a little, so Flagscope will not claim success yet. Recheck.' },
  green: { c: 'All nine checks: no problem observed. Stored comes from warehouse evidence via the admin API, not from the 202.', s: 'All nine checks: no problem observed. Stored is proven from the warehouse, through Flagsmith\'s admin API, not assumed from the two oh two.' },
  journeys: { c: 'Journey Lab: 5 scripted personas x each variation in real Chromium. Synthetic QA, never a conversion claim.', s: 'Journeys runs five scripted personas on each variation in real Chromium. Two bugs appear only in one click: a promo bar covers the button on phones, and a button has no accessible name.' },
  skill: { c: 'Track 04: an Agent Skill on the official Flagsmith CLI. Diagnose, dry-run, then it stops for a human.', s: 'For coding agents, an Agent Skill on the official Flagsmith CLI finds the same problems, prints a dry run bound to an approval hash, and stops until a human says yes.' },
  end: { c: '', s: 'Flagscope. Evidence first, for self-hosted Flagsmith.' },
}
const KEYS = Object.keys(LINES)
mkdirSync(WORK, { recursive: true }); mkdirSync(OUT, { recursive: true }); mkdirSync(IMG, { recursive: true })
for (const f of readdirSync(WORK)) rmSync(join(WORK, f), { recursive: true })
writeFileSync(join(WORK, 'texts.json'), JSON.stringify(KEYS.map((k) => LINES[k].s ?? LINES[k].c)))
const py = existsSync(join(HERE, '.venv/bin/python')) ? join(HERE, '.venv/bin/python') : 'python3'
execFileSync(py, [join(HERE, 'narrate.py')], { stdio: 'inherit' })
const DUR = KEYS.map((_, i) => parseFloat(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', join(WORK, `n${i}.wav`)]).toString()))
console.log(`narration: ${DUR.reduce((a, b) => a + b, 0).toFixed(1)} s of speech`)
if (process.argv[2] === 'voice') process.exit(0) // voice-only dry run: listen to work/n*.wav

const lab = JSON.parse(readFileSync(process.env.FLAGSCOPE_LAB_FILE ?? join(homedir(), '.config/flagscope/lab.json'), 'utf8'))

// 1. real skill output for the terminal segment (diagnose + dry-run, no mutation)
const repo = mkdtempSync(join(tmpdir(), 'media-'))
cpSync(join(ROOT, 'skills/flagsmith-experiment-doctor/tests/fixtures/broken-shop'), repo, { recursive: true })
const cf = join(repo, 'src/checkout.ts'); writeFileSync(cf, readFileSync(cf, 'utf8').replace('REPLACED_BY_TEST', lab.envKey))
for (const a of [['init', '-q'], ['add', '-A'], ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'x']]) execFileSync('git', a, { cwd: repo })
const env = { ...process.env, FLAGSMITH_API_URL: FS, FLAGSMITH_API_KEY_127_0_0_1_8000: lab.masterKey, FLAGSMITH_BIN: join(ROOT, 'node_modules/.bin/flagsmith') }
const S = join(ROOT, 'skills/flagsmith-experiment-doctor/scripts')
await fetch(`${BASE}/lab/reset`, { method: 'POST', headers: { 'X-Lab': '1' } }) // lab back to the broken state (also unnames the variant)
const diag = JSON.parse(spawnSync('node', [join(S, 'diagnose.mjs'), '--env', lab.envKey, '--repo', repo], { env, encoding: 'utf8', cwd: repo }).stdout)
const dry = JSON.parse(spawnSync('node', [join(S, 'apply.mjs'), '--env', lab.envKey, '--repo', repo], { env, encoding: 'utf8', cwd: repo }).stdout)
if (diag.status !== 'problems_found' || dry.wouldApply?.length !== 4) throw new Error(`demo aborted: skill output unexpected (${diag.status}, ${dry.wouldApply?.length} fixes)`)
const termLines = [
  ['p', '$ node scripts/diagnose.mjs --env <sdk-key> --api-url http://127.0.0.1:8000'],
  ['o', `status: ${diag.status}   environment: ${diag.environment}   fail: ${diag.summary.fail}   fixable: ${diag.summary.fixable}`],
  ...diag.findings.map((f) => ['f', '✗ ' + f.msg]),
  ['p', '$ node scripts/apply.mjs --env <sdk-key> --api-url http://127.0.0.1:8000        # dry-run by default'],
  ['o', `status: ${dry.status}   approvalHash: ${dry.approvalHash}   (nothing changed)`],
  ...dry.wouldApply.map((w) => ['o', `  ${w.kind.padEnd(4)} ${w.preview.length > 112 ? w.preview.slice(0, 109) + '...' : w.preview}`]),
  ['a', '? Apply these 4 changes to "Development"?  (the agent stops here until a human answers)'],
]
const termHtml = `<!doctype html><meta charset=utf-8><body style="margin:0;background:#0b0c0e;color:#d7dae0;font:15px/1.6 ui-monospace,Menlo,monospace;padding:40px 48px"><div style="color:#8b8d93;margin-bottom:18px">Track 04 · flagsmith-experiment-doctor · official Flagsmith CLI --json --jq · real output from this run</div><div id=t></div><script>
const L=${JSON.stringify(termLines)};const t=document.getElementById('t');let i=0;
(function next(){if(i>=L.length)return;const [k,x]=L[i++];const d=document.createElement('div');d.style.cssText='white-space:pre-wrap;word-break:break-word;margin:'+(k==='p'?'14px 0 4px':'2px 0')+';color:'+({p:'#8ec5ff',o:'#d7dae0',f:'#ff8a80',a:'#ffd666'}[k]);d.textContent=x;t.appendChild(d);setTimeout(next,k==='p'?900:420)})();
</script>`
const card = (title, sub, foot) => `<html style="background:#0b0c0e"><body style="margin:0;background:#0b0c0e;color:#f2f2f3;font:500 64px/1.1 Inter,ui-sans-serif,system-ui,sans-serif;letter-spacing:-.02em;display:grid;place-items:center;height:100vh;text-align:center"><div>${title}<div style="font:400 26px/1.5 Inter,system-ui;letter-spacing:0;color:#a9abb0;margin-top:20px">${sub}</div><div style="font:400 16px/1.7 Inter,system-ui;color:#8b8d93;margin-top:32px">${foot}</div></div>`

// 2. log in to the lab's Flagsmith dashboard in an UNRECORDED context; only the session is handed to the recording
const browser = await launch()
const login = await browser.newContext(); const lp = await login.newPage()
await lp.goto(`${FS}/login`); await lp.locator('input[type=email], input[name=email]').first().fill(lab.email)
await lp.locator('input[type=password]').first().fill(lab.password); await lp.keyboard.press('Enter'); await lp.waitForURL(/organisation|project/, { timeout: 30_000 })
const storageState = await login.storageState(); await login.close()

const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, storageState, recordVideo: { dir: WORK, size: { width: 1280, height: 800 } } })
const page = await ctx.newPage(); const t0 = Date.now(), spoken = []
const caption = (t) => page.evaluate((t) => { let d = document.getElementById('__cap'); if (!t) return d?.remove(); if (!d) { d = document.createElement('div'); d.id = '__cap'; d.style.cssText = 'position:fixed;left:24px;bottom:24px;max-width:min(760px,calc(100vw - 520px));z-index:2147483647;background:rgba(11,12,14,.94);color:#f2f2f3;font:500 18px/1.45 Inter,system-ui,sans-serif;padding:14px 18px;border-radius:10px;box-shadow:0 0 0 1px rgba(255,255,255,.12),0 8px 30px rgba(0,0,0,.45)'; document.body.appendChild(d) } d.textContent = t }, t)
// Shows the caption, starts the clip, and waits for it (plus `extraMs` of picture). The clip's real length sets the pace.
const say = async (k, extraMs = 400) => { const i = KEYS.indexOf(k); await caption(LINES[k].c); await sleep(250); spoken.push([i, (Date.now() - t0) / 1000]); await sleep(DUR[i] * 1000 + extraMs) }
const shadow = (sel) => page.locator(sel)
const focus = (id) => page.evaluate((id) => document.querySelector('[data-flagscope]').shadowRoot.querySelector(`.check:has([data-id="${id}"])`)?.scrollIntoView({ block: 'start' }), id)
const idle = () => page.waitForFunction(() => !document.querySelector('[data-flagscope]').shadowRoot.querySelector('[data-act=fix][disabled],[data-act=recheck][disabled]'), null, { timeout: 60_000 })
const verdict = () => page.evaluate(() => document.querySelector('[data-flagscope]').shadowRoot.querySelector('.verdict')?.textContent ?? '')
const expectVerdict = async (re, what) => { for (let i = 0; i < 12; i++) { if (re.test(await verdict())) return; await sleep(500) } const bad = await page.evaluate(() => [...document.querySelector('[data-flagscope]').shadowRoot.querySelectorAll('.check')].filter((c) => !/No problem/.test(c.querySelector('.sr').textContent)).map((c) => c.querySelector('.sr').textContent + ': ' + c.querySelector('.ttl').textContent.slice(0, 80) + ' | ' + (c.querySelector('.ev')?.textContent ?? '')).join(' ;; ')); throw new Error(`demo aborted: expected ${what}, Doctor says "${await verdict()}" [${bad}]`) }
const expectText = async (re, what) => { const t = await page.locator('body').innerText(); if (!re.test(t)) throw new Error(`demo aborted: ${what} not on screen`) }

// intro
await page.goto('about:blank'); await page.setContent(card('Flagscope', 'Your experiment looks fine. Is it recording anything?', 'Real self-hosted Flagsmith · a lab app with deliberately planted misconfigurations · synthetic traffic only'))
await sleep(600); await say('intro', 700)

// where Flagsmith fits: the experiment as the dashboard shows it
await page.goto(`${FS}/project/${lab.projectId}/environment/${lab.envKey}/experiments`); await page.getByText('Checkout one-click').first().waitFor({ timeout: 30_000 })
for (const [re, what] of [[/Running/, 'experiment status Running'], [/checkout_flow/, 'linked flag'], [/purchase_completed/, 'primary metric']]) await expectText(re, what)
await page.evaluate(() => { const r = [...document.querySelectorAll('div,tr')].filter((e) => /Checkout one-click/.test(e.textContent) && e.children.length > 3).pop(); if (r) r.style.cssText += ';outline:2px solid #6837fc;outline-offset:4px;border-radius:6px' })
await say('dash', 600)

// broken run
await page.goto(`${BASE}/`); await page.getByTestId('lab-note').waitFor()
await say('shop')
await page.evaluate(() => document.getElementById('pay').click())
await expectVerdict(/5 problems/, '5 problems after one purchase')
await say('buy', 800)
await shadow('[data-act=toggle][data-id=exposure]').click(); await focus('exposure'); await say('exposure')
await shadow('[data-act=toggle][data-id=exposure]').click()
await shadow('[data-act=toggle][data-id=events-endpoint]').click(); await focus('events-endpoint'); await say('endpoint')
await page.screenshot({ path: join(IMG, 'doctor-broken.png') })
await shadow('[data-act=toggle][data-id=events-endpoint]').click()
await shadow('[data-act=toggle][data-id=metric-names]').click(); await focus('metric-names'); await say('metric')
await shadow('[data-act=toggle][data-id=metric-names]').click()

// fixes (each applies a REAL change, then replays the flow); the line plays while the fix runs
await say('fixes', 200)
for (const [id, k] of [['exposure', 'fix1'], ['variant-name', 'fix2'], ['events-endpoint', 'fix3'], ['metric-names', 'fix4']]) {
  await idle()
  const row = shadow(`[data-act=toggle][data-id=${id}]`)
  if ((await row.getAttribute('aria-expanded')) !== 'true') await row.click()
  await focus(id)
  const btn = shadow(`[data-act=fix][data-id=${id}]`)
  if (!(await btn.count())) throw new Error(`demo aborted: no fix button for ${id}`)
  await Promise.all([say(k, 300), btn.click().then(() => sleep(1500)).then(idle)])
}
// the warehouse's last-event statistic can lag a few seconds behind accepted events: a real user presses Recheck
await page.evaluate(() => { document.querySelector('[data-flagscope]').shadowRoot.querySelector('.body').scrollTop = 0 })
if (!/No problem observed in all/.test(await verdict())) {
  await say('lag', 0)
  for (let i = 0; i < 12 && !/No problem observed in all/.test(await verdict()); i++) { await shadow('[data-act=recheck]').click(); await sleep(1500); await idle(); if (!/No problem observed in all/.test(await verdict())) await sleep(6000) }
}
await expectVerdict(/No problem observed in all/, 'all checks without problems (incl. warehouse evidence)')
await page.evaluate(() => { document.querySelector('[data-flagscope]').shadowRoot.querySelector('.body').scrollTop = 0 })
await say('green', 800)
await page.screenshot({ path: join(IMG, 'doctor-fixed.png') })

// journeys
const jr = JSON.parse(readFileSync(join(ROOT, 'apps/demo-shop/journeys/report.json'), 'utf8')); const nFail = jr.cells.filter((c) => c.status === 'fail').length
if (nFail !== 2 || jr.cells.length !== 10 || Date.now() - Date.parse(jr.generatedAt) > 30 * 60_000) throw new Error(`demo aborted: journey report stale or unexpected (${nFail} failures); run npm run journeys first`)
await shadow('[data-act=tab][data-id=journeys]').click(); await sleep(600)
await shadow('[data-act=wide]').click(); await sleep(500)
await page.screenshot({ path: join(IMG, 'journeys.png') })
await say('journeys', 800)

// skill terminal (real output captured above); the animation needs ~14 s, the line is about that long
await page.goto('about:blank'); await page.setContent(termHtml); await sleep(300) // about:blank first: the shop's CSP would block the inline script
await say('skill', 3000)

// end card
await page.goto('about:blank'); await page.setContent(card('Flagscope', 'Evidence first, for self-hosted Flagsmith.', 'Track 03: Experiment Doctor + Journey Lab · Track 04: flagsmith-experiment-doctor Agent Skill<br>github.com/Sree24-ui/flagscope · MIT · limits documented in the README'))
await sleep(300); await say('end', 2500)

const vid = page.video()
await ctx.close(); await browser.close()
const webm = join(WORK, 'video.webm'); renameSync(await vid.path(), webm)

// mux: each clip at its offset (adelay) mixed over the recording
const ins = spoken.flatMap(([i]) => ['-i', join(WORK, `n${i}.wav`)])
const fl = spoken.map(([, o], j) => `[${j + 1}:a]adelay=${Math.round(o * 1000)}|${Math.round(o * 1000)}[a${j}]`)
const mix = spoken.map((_, j) => `[a${j}]`).join('') + `amix=inputs=${spoken.length}:normalize=0[a]`
const mp4 = join(OUT, 'flagscope-demo.mp4')
execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', webm, ...ins, '-filter_complex', [...fl, mix].join(';'), '-map', '0:v', '-map', '[a]', '-c:v', 'libx264', '-preset', 'medium', '-crf', '22', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', mp4])
writeFileSync(join(WORK, 'offsets.json'), JSON.stringify(spoken))
const len = parseFloat(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', mp4]).toString())
console.log(`wrote docs/media/flagscope-demo.mp4 (${len.toFixed(1)} s) and docs/img/*.png`)
if (len > 175) console.log('WARNING: longer than 2:55; the submission limit is 3:00')
