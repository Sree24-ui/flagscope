import { diagnose, summarise } from '../doctor'
import type { Instrument } from '../instrument'
import type { Finding, ServerEvidence, Snapshot, Status } from '../types'
import { STYLES } from './styles'

export interface JourneyCell { persona: string; variant: string; assignment: 'natural' | 'forced'; status: 'pass' | 'fail'; ms: number; reason?: string; reproduce?: string; screenshot?: string; steps?: { name: string; ok: boolean; ms: number }[] }
export interface JourneyReport { generatedAt: string; synthetic: true; cells: JourneyCell[]; note?: string; eventsSent?: boolean; plantedDefects?: boolean }

export interface OverlayOptions {
  /** Makes the Recheck button available: re-exercise the code path (e.g. re-render the page) after Flagscope forgot what it observed. Without it, Doctor offers a non-destructive Refresh. */
  rerun?: () => Promise<void> | void
  /** Lab/dev only. A failing check with a matching entry gets a button that runs `run`. Label it honestly (e.g. "Simulate fix (lab)"). */
  applyFix?: Record<string, { label: string; run: () => Promise<void> }>
  /** Optional admin-API evidence (warehouse). Never fetched by Flagscope itself; supply it from a server you control. */
  serverEvidence?: () => Promise<ServerEvidence | undefined>
  /** Provide a Playwright journey report to get a Journeys tab. */
  journeys?: () => Promise<JourneyReport | undefined>
  startOpen?: boolean
}

type Tab = 'flags' | 'experiments' | 'events' | 'doctor' | 'journeys'
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
const md = (t: string) => esc(t).replace(/`([^`]+)`/g, '<code>$1</code>')
const withTimeout = <T,>(p: Promise<T>, ms: number, what: string) => new Promise<T>((res, rej) => { const t = setTimeout(() => rej(new Error(`${what} did not finish within ${Math.round(ms / 1000)} s`)), ms); p.then((v) => { clearTimeout(t); res(v) }, (e) => { clearTimeout(t); rej(e) }) })

const I = (d: string, cls = 'i') => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`
const ST: Record<Status, string> = {
  fail: `<svg class="i st" viewBox="0 0 24 24" style="color:var(--fail)" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M9 9l6 6M15 9l-6 6"/></svg>`,
  warn: `<svg class="i st" viewBox="0 0 24 24" style="color:var(--warn)" aria-hidden="true"><path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17v.01"/></svg>`,
  pass: `<svg class="i st" viewBox="0 0 24 24" style="color:var(--ok)" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.7 2.7L16 9.5"/></svg>`,
  unknown: `<svg class="i st" viewBox="0 0 24 24" style="color:var(--mute)" aria-hidden="true"><circle cx="12" cy="12" r="9" stroke-dasharray="3 3"/><path d="M12 8v5M12 16.5v.01"/></svg>`,
}
const STL: Record<Status, string> = { fail: 'Failing', warn: 'Warning', pass: 'No problem observed', unknown: 'Not observable yet' }
const MARK = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12h8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M14 8l4 4M18 8l-4 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" opacity=".0"/><circle cx="13" cy="12" r="2.2" fill="currentColor"/><path d="M17 12h5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-dasharray="1 4"/></svg>`
const PIPE: [string, string][] = [['Init', 'events-enabled'], ['Identity', 'identity'], ['Exposure', 'exposure'], ['Variant', 'variant-name'], ['Endpoint', 'events-endpoint'], ['Delivery', 'events-delivery'], ['Stored', 'warehouse'], ['Metric', 'metric-names']]
const COLOR: Record<Status, string> = { fail: 'var(--fail)', warn: 'var(--warn)', pass: 'var(--ok)', unknown: 'var(--mute)' }
const dur = (ms: unknown) => { const n = Number(ms) || 0; return n >= 1000 ? `${(n / 1000).toFixed(1)} s` : `${Math.round(n)} ms` }
const ago = (now: number, at: number) => { const s = Math.max(0, Math.round((now - at) / 1000)); return s < 90 ? `${s}s ago` : `${Math.round(s / 60)}m ago` }

export function mountOverlay(inst: Instrument, opts: OverlayOptions = {}) {
  const host = document.createElement('div')
  host.setAttribute('data-flagscope', '')
  const root = host.attachShadow({ mode: 'open' })
  let open = !!opts.startOpen, wide = false, tab: Tab = 'doctor'
  const expanded = new Set<string>()
  let busy: string | null = null
  const errors = new Map<string, string>()
  let server: ServerEvidence | undefined, report: JourneyReport | undefined, extrasNote = '', loadingExtras = false
  let animatedKey = '', announced = '', scheduled = 0, destroyed = false
  const tabs = (): [Tab, string][] => [['flags', 'Flags'], ['experiments', 'Experiments'], ['events', 'Events'], ['doctor', 'Doctor'], ...(opts.journeys ? [['journeys', 'Journeys'] as [Tab, string]] : [])]

  root.innerHTML = `<style>${STYLES}</style><button class="launch" data-act="open" aria-label="Open Flagscope">${MARK}<span>Flagscope</span><span class="n" data-slot="lcount"></span></button><aside class="fs" aria-label="Flagscope" hidden>
    <div class="head"><span class="brand">${MARK}Flagscope</span><span class="meta" data-slot="meta"></span><span class="sp"></span><button class="ibtn" data-act="wide" aria-label="Toggle full-width view" aria-pressed="false">${I('<path d="M9 4H4v5M15 20h5v-5M4 4l6 6M20 20l-6-6"/>')}</button><button class="ibtn" data-act="close" aria-label="Close Flagscope">${I('<path d="M6 6l12 12M18 6L6 18"/>')}</button></div>
    <div class="tabs" role="tablist" aria-label="Flagscope sections" data-slot="tabs"></div>
    <div class="body" role="tabpanel" tabindex="0" data-slot="body"></div>
    <div class="foot" data-slot="foot"></div><div class="sr" role="status" aria-live="polite" data-slot="live"></div></aside>`
  const $ = (s: string) => root.querySelector(`[data-slot=${s}]`) as HTMLElement
  const panel = root.querySelector('.fs') as HTMLElement, launcher = root.querySelector('.launch') as HTMLElement

  const snap = (): Snapshot => ({ ...inst.snapshot(), server })
  const countOf = (fs: Finding[]) => { const t = summarise(fs); return { t, badge: t.fail ? { c: 'fail', v: String(t.fail) } : t.warn ? { c: 'warn', v: String(t.warn) } : !t.unknown ? { c: 'ok', v: '✓' } : { c: '', v: '' } } }

  // ---- views ----
  function pipelineSVG(fs: Finding[], fresh: boolean) {
    const st = (id: string): Status => fs.find((f) => f.id === id)?.status ?? 'unknown'
    const W = 400, y = 28, x = (i: number) => 28 + (i * (W - 56)) / (PIPE.length - 1)
    const firstBad = PIPE.findIndex(([, id]) => st(id) !== 'pass')
    const endOk = firstBad === -1 ? PIPE.length - 1 : Math.max(0, firstBad - 1)
    const okLen = Math.round(x(endOk) - x(0))
    const brk = firstBad > 0 && st(PIPE[firstBad]![1]) === 'fail' ? `<path d="M${x(firstBad) - 22} ${y - 6}l6 12M${x(firstBad) - 16} ${y - 6}l-6 12" stroke="var(--fail)" stroke-width="2" stroke-linecap="round"/>` : ''
    const rest = firstBad === -1 ? '' : `<line x1="${x(endOk)}" y1="${y}" x2="${x(PIPE.length - 1)}" y2="${y}" stroke="var(--line-strong)" stroke-width="2" stroke-dasharray="2 5" stroke-linecap="round"/>`
    const nodes = PIPE.map(([label, id], i) => { const s = st(id); return `<g><circle cx="${x(i)}" cy="${y}" r="6" fill="${s === 'unknown' ? 'var(--bg)' : COLOR[s]}" stroke="${COLOR[s]}" stroke-width="2" ${s === 'unknown' ? 'stroke-dasharray="3 3"' : ''}/><text x="${x(i)}" y="${y + 24}" text-anchor="middle" class="${s === 'fail' ? 'bad' : 'good'}">${label}</text></g>` }).join('')
    const label = firstBad === -1 ? 'every stage shows no problem' : `the signal is confirmed up to ${PIPE[endOk]![0]}, then stops at ${PIPE[firstBad]![0]} (${STL[st(PIPE[firstBad]![1])].toLowerCase()})`
    return `<svg viewBox="0 0 ${W} 64" role="img" aria-label="Pipeline: ${esc(label)}">${rest}<line x1="${x(0)}" y1="${y}" x2="${x(PIPE.length - 1)}" y2="${y}" stroke="var(--line)" stroke-width="2" ${firstBad === -1 ? 'opacity="0"' : ''}/><line class="${fresh && !matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'pulse' : ''}" style="--len:${okLen}" x1="${x(0)}" y1="${y}" x2="${x(endOk)}" y2="${y}" stroke="var(--ok)" stroke-width="2.5" stroke-linecap="round"/>${brk}${nodes}</svg>`
  }
  const verdictOf = (fs: Finding[]) => {
    const { fail, warn, pass, unknown } = summarise(fs)
    if (fail) return { cls: 'fail', html: `<span class="k">${fail} problem${fail > 1 ? 's' : ''}</span> found that can keep this experiment from recording clean data`, text: `${fail} problems found` }
    if (warn) return { cls: '', html: `No failures, <span class="w">${warn} warning${warn > 1 ? 's' : ''}</span> to look at`, text: `${warn} warnings` }
    if (unknown) return { cls: '', html: `No problem observed in ${pass} of ${fs.length} checks. ${unknown} ${unknown > 1 ? 'have' : 'has'} no evidence yet`, text: `${pass} of ${fs.length} checks without problems, ${unknown} not observable yet` }
    return { cls: '', html: `<span class="g">No problem observed</span> in all ${fs.length} checks`, text: 'No problem observed in all checks' }
  }

  function viewDoctor(fs: Finding[], visible: boolean): string {
    const v = verdictOf(fs), key = fs.map((f) => f.id + f.status).join()
    const fresh = visible && key !== animatedKey; if (visible) animatedKey = key
    const stop = PIPE.find(([, id]) => fs.find((f) => f.id === id)?.status === 'fail')?.[0]
    const items = fs.map((f) => {
      const fix = f.status === 'fail' ? opts.applyFix?.[f.id] : undefined
      const err = errors.get(f.id)
      const isOpen = expanded.has(f.id)
      return `<li class="check"><button class="hd" data-act="toggle" data-id="${esc(f.id)}" aria-expanded="${isOpen}" aria-controls="d-${esc(f.id)}">${ST[f.status]}<span><span class="ttl">${esc(f.title)}<span> · ${md(f.what)}</span></span>${f.evidence[0] ? `<span class="ev">${esc(f.evidence[0])}</span>` : ''}<span class="sr">${STL[f.status]}</span></span>${I('<path d="M9 6l6 6-6 6"/>', 'i chev')}</button>
      <div class="detail" id="d-${esc(f.id)}" ${isOpen ? '' : 'hidden'}><dl><dt>Status</dt><dd>${STL[f.status]}</dd><dt>Why it matters</dt><dd>${md(f.why)}</dd><dt>Where</dt><dd>${md(f.where)}</dd><dt>Evidence</dt><dd>${f.evidence.length ? f.evidence.map((e) => `<span class="mono">${esc(e)}</span>`).join('') : '<span class="note">None yet. Flagscope does not guess.</span>'}</dd><dt>Reproduce</dt><dd>${md(f.repro)}</dd><dt>Fix</dt><dd>${md(f.fix)}</dd></dl>
      ${fix ? `<div class="actions"><button class="btn pri" data-act="fix" data-id="${esc(f.id)}" ${busy ? 'disabled' : ''}>${busy === f.id ? '<span class="spin" aria-hidden="true"></span>' : ''}${esc(fix.label)}</button></div>` : ''}${err ? `<div class="err" role="alert">${esc(err)}</div>` : ''}</div></li>`
    }).join('')
    return `<p class="verdict ${v.cls}">${v.html}</p><p class="sub">Judged only from what this page's SDK did and what the server answered.</p>
    <div class="trace">${pipelineSVG(fs, fresh)}<div class="trace-cap"><span>${stop ? `Stops at <b>${esc(stop)}</b>` : 'No failing stage'}</span><button class="link" data-act="${opts.rerun ? 'recheck' : 'refresh'}" ${busy ? 'disabled' : ''}>${busy === 'recheck' ? 'Rechecking…' : opts.rerun ? 'Recheck' : 'Refresh'}</button></div></div>
    ${errors.get('__recheck') ? `<div class="err" role="alert">${esc(errors.get('__recheck'))}</div>` : ''}<ul class="checks">${items}</ul>`
  }

  function viewFlags(s: Snapshot): string {
    if (!s.flags.length) return '<p class="sub">No flags loaded yet. If your app has not called <code>init</code> for this identity, there is nothing to show.</p>'
    const rows = s.flags.map((f) => `<tr><td><b>${esc(f.name)}</b></td><td><span class="tag ${f.enabled ? 'on' : ''}">${f.enabled ? 'on' : 'off'}</span></td><td class="mono" title="${esc(JSON.stringify(f.value) ?? '')}">${esc(JSON.stringify(f.value) ?? '—')}</td><td class="mono">${esc(f.variant ?? '—')}</td><td>${f.experiment ? `<span class="tag ${f.experiment.inExperiment ? 'exp' : ''}">${f.experiment.inExperiment ? 'enrolled' : 'not enrolled'}</span>` : ''}</td></tr>`).join('')
    return `<div class="scroll" tabindex="0" role="region" aria-label="Flags table"><table class="tbl"><thead><tr><th>Flag</th><th>State</th><th>Value</th><th>Variant</th><th>Experiment</th></tr></thead><tbody>${rows}</tbody></table></div><p class="note" style="margin-top:12px">Identity <span class="mono">${esc(s.identity ?? 'none')}</span>. Values are what the SDK returned. Flagscope never changes flags.</p>`
  }
  function viewExperiments(s: Snapshot, fs: Finding[]): string {
    const exps = s.flags.filter((f) => f.experiment)
    if (!exps.length) return '<p class="sub">No flag for this identity belongs to an experiment. Without an identity, Flagsmith returns no experiment data.</p>'
    const ex = fs.find((f) => f.id === 'exposure')!
    return exps.map((f) => `<h2>${esc(f.experiment!.name)}</h2><dl class="kv"><dt>Flag</dt><dd class="mono">${esc(f.name)}</dd><dt>Enrollment</dt><dd>${f.experiment!.inExperiment ? 'Enrolled (the server reports <code>inExperiment</code>)' : 'Not enrolled'}</dd><dt>Variant</dt><dd class="mono">${esc(f.variant ?? 'none (no name set)')}</dd><dt>Exposure</dt><dd>${ST[ex.status]} ${md(ex.what)}</dd></dl>`).join('') + '<p class="note" style="margin-top:16px">A variant value alone does not prove enrollment or a recorded exposure, so Flagscope reports them separately.</p>'
  }
  function viewEvents(s: Snapshot): string {
    const ev = s.http.filter((h) => h.kind === 'events')
    const calls = s.calls.filter((c) => !c.error && (c.api === 'trackEvent' || c.api === 'trackExposureEvent' || c.api === 'getExperimentFlag')).reduce((a, c) => a + (c.count ?? 1), 0)
    const ok = ev.filter((e) => e.status && e.status < 300).reduce((a, e) => a + (e.events?.length ?? 0), 0)
    const rows = [...ev].reverse().map((e) => `<div class="row"><span class="t">${ago(s.now, e.at)}</span><span class="nm">${esc((e.events ?? []).map((x) => x.event).join(', ') || 'events request')}<span class="u">${esc(e.url)}</span></span><span class="mono" style="color:${e.status && e.status < 300 ? 'var(--ok)' : 'var(--fail)'}">${esc(e.status ?? e.errorName ?? 'error')}</span></div>`).join('')
    return `<div class="stat"><span>SDK calls <b>${calls}</b></span><span>Events accepted <b>${ok}</b></span><span>Accepted does not mean stored</span></div>${rows || '<p class="sub">No events request yet. Flush with <code>flagsmith.flushEvents()</code>.</p>'}${s.dropped && (s.dropped.http || s.dropped.calls) ? `<p class="note">Older observations were dropped (${s.dropped.http} requests, ${s.dropped.calls} calls).</p>` : ''}`
  }
  function viewJourneys(): string {
    if (loadingExtras && !report) return '<p class="sub">Loading journey report…</p>'
    const cells = Array.isArray(report?.cells) ? report!.cells.filter((c) => c && typeof c === 'object') : []
    if (!report || !cells.length) return `<p class="sub">No journey report loaded. Run <code>npm run journeys</code>, then reopen this tab.</p>${extrasNote ? `<p class="note">${esc(extrasNote)}</p>` : ''}`
    const t = Date.parse(report.generatedAt), mins = Number.isFinite(t) ? Math.round((Date.now() - t) / 60000) : NaN
    const stale = !Number.isFinite(mins) || mins > 30
    const personas = [...new Set(cells.map((c) => String(c.persona)))], cols = [...new Set(cells.map((c) => `${c.variant}|${c.assignment}`))]
    const cell = (p: string, col: string) => { const [v, a] = col.split('|'); const c = cells.find((x) => String(x.persona) === p && `${x.variant}|${x.assignment}` === col); if (!c) return '<td><span class="note">—</span></td>'; const good = c.status === 'pass'; return `<td><div class="cellb">${ST[good ? 'pass' : 'fail']}<span>${good ? 'Pass' : 'Fail'}<small>${esc(a === 'forced' ? 'forced locally' : 'natural')} · ${esc(dur(c.ms))}</small></span></div></td>` }
    const fails = cells.filter((c) => c.status === 'fail')
    return `<p class="sub">Scripted browser personas (Playwright). Pre-launch QA of a flow, never evidence about real users or conversion. ${report.eventsSent ? 'Events WERE sent to the lab.' : 'No events were sent to Flagsmith.'} <span class="${stale ? 'stale' : ''}">${Number.isFinite(mins) ? `Generated ${mins < 2 ? 'just now' : `${mins} min ago`}${stale ? ': may be stale' : ''}.` : 'Generation time unknown.'}</span></p>
    <div class="scroll" tabindex="0" role="region" aria-label="Journey results"><table class="matrix"><thead><tr><th>Persona</th>${cols.map((c) => `<th>${esc(c.split('|')[0])}${c.endsWith('forced') ? ' (forced)' : ''}</th>`).join('')}</tr></thead><tbody>${personas.map((p) => `<tr><td>${esc(p)}</td>${cols.map((c) => cell(p, c)).join('')}</tr>`).join('')}</tbody></table></div>
    ${fails.map((c) => `<h2>${esc(c.persona)} on ${esc(c.variant)}${c.assignment === 'forced' ? ' (forced locally)' : ''} failed</h2><div class="code">${esc(c.reason ?? '')}</div>${Array.isArray(c.steps) ? `<ol class="steps">${c.steps.map((s, i) => `<li><span class="x ${s.ok ? '' : 'bad'}">${i + 1}</span><span ${s.ok ? '' : 'class="bad"'}>${esc(s.name)}</span><span class="x">${esc(dur(s.ms))}</span></li>`).join('')}</ol>` : ''}${typeof c.screenshot === 'string' && /^\/(?!\/)[\w./-]+$/.test(c.screenshot) ? `<img class="shot" alt="Failure screenshot: ${esc(c.persona)} on ${esc(c.variant)}" src="${esc(c.screenshot)}">` : ''}${c.reproduce ? `<div class="code" style="margin-top:8px">${esc(c.reproduce)}</div>` : ''}`).join('')}`
  }

  // ---- render (coalesced; preserves focus and scroll) ----
  function render() {
    scheduled = 0
    if (destroyed) return
    const s = snap(), fs = diagnose(s), { badge } = countOf(fs)
    const lc = $('lcount'); lc.textContent = badge.v; lc.className = `n ${badge.c}`
    launcher.hidden = open; panel.hidden = !open
    if (!open) return
    panel.classList.toggle('wide', wide); (root.querySelector('[data-act=wide]') as HTMLElement).setAttribute('aria-pressed', String(wide))
    $('meta').textContent = s.sdkVersion ? `SDK ${s.sdkVersion}` : ''
    if (!tabs().some(([k]) => k === tab)) tab = 'doctor'
    const tabsEl = $('tabs'), tabFocus = root.activeElement && tabsEl.contains(root.activeElement) ? (root.activeElement as HTMLElement).id : ''
    tabsEl.innerHTML = tabs().map(([k, l]) => `<button class="tab" role="tab" id="t-${k}" aria-selected="${tab === k}" aria-controls="panel" tabindex="${tab === k ? 0 : -1}" data-act="tab" data-id="${k}">${l}${k === 'doctor' && badge.v ? `<span class="n ${badge.c}">${badge.v}</span>` : ''}</button>`).join('')
    if (tabFocus) (root.getElementById(tabFocus) as HTMLElement | null)?.focus({ preventScroll: true })
    const body = $('body'); body.setAttribute('aria-labelledby', `t-${tab}`); body.id = 'panel'
    const prevScroll = body.scrollTop, active = root.activeElement as HTMLElement | null
    const keep = active && body.contains(active) ? { a: active.dataset.act, i: active.dataset.id } : null
    body.innerHTML = { flags: () => viewFlags(s), experiments: () => viewExperiments(s, fs), events: () => viewEvents(s), doctor: () => viewDoctor(fs, true), journeys: () => viewJourneys() }[tab]()
    body.scrollTop = prevScroll
    if (keep?.a) (body.querySelector(`[data-act="${keep.a}"]${keep.i ? `[data-id="${keep.i}"]` : ''}`) as HTMLElement | null)?.focus({ preventScroll: true })
    $('foot').textContent = tab === 'doctor' ? 'Evidence: this page (SDK calls, HTTP responses). Stored also uses admin-API data you supply.' : tab === 'journeys' ? 'Synthetic test outcomes from a lab app.' : 'Read-only view of what the SDK returned and sent.'
    const v = verdictOf(fs).text; if (v !== announced) { announced = v; $('live').textContent = `Flagscope Doctor: ${v}` }
  }
  const schedule = () => { if (scheduled || destroyed) return; scheduled = 1; const f = () => { if (!destroyed) render() }; if (typeof requestAnimationFrame === 'function' && document.visibilityState === 'visible') { scheduled = requestAnimationFrame(f) } else setTimeout(f, 32) }

  async function refreshExtras() {
    if (!opts.serverEvidence && !opts.journeys) return
    loadingExtras = true; extrasNote = ''; schedule()
    const [a, b] = await Promise.allSettled([opts.serverEvidence ? withTimeout(opts.serverEvidence(), 8000, 'Server evidence') : Promise.resolve(undefined), opts.journeys ? withTimeout(opts.journeys(), 8000, 'Journey report') : Promise.resolve(undefined)])
    if (a.status === 'fulfilled') server = a.value; else extrasNote = `Warehouse evidence unavailable: ${(a.reason as Error)?.message ?? a.reason}`
    if (b.status === 'fulfilled') report = b.value; else extrasNote = `${extrasNote} Journey report unavailable: ${(b.reason as Error)?.message ?? b.reason}`.trim()
    loadingExtras = false; schedule()
  }

  const focusLauncher = () => launcher.focus()
  const focusTab = () => (root.querySelector(`#t-${tab}`) as HTMLElement | null)?.focus()
  root.addEventListener('click', async (e) => {
    const el = (e.target as HTMLElement).closest('[data-act]') as HTMLElement | null
    if (!el) return
    const act = el.dataset.act, id = el.dataset.id
    if (act === 'open') { open = true; render(); focusTab(); void refreshExtras(); return }
    if (act === 'close') { open = false; render(); focusLauncher(); return }
    if (act === 'wide') wide = !wide
    else if (act === 'tab') { tab = id as Tab; if (tab === 'journeys') void refreshExtras() }
    else if (act === 'toggle' && id) { expanded.has(id) ? expanded.delete(id) : expanded.add(id) }
    else if (act === 'refresh') { void refreshExtras() }
    else if ((act === 'recheck' || act === 'fix') && !busy) {
      busy = act === 'fix' ? id! : 'recheck'; errors.clear(); render()
      try {
        if (act === 'fix') await withTimeout(Promise.resolve(opts.applyFix?.[id!]?.run()), 20_000, 'The fix')
        inst.reset()
        await withTimeout(Promise.resolve(opts.rerun?.()), 20_000, 'Recheck')
        await refreshExtras()
        for (let i = 0; i < 4 && opts.serverEvidence && diagnose(snap()).find((f) => f.id === 'warehouse')?.what.includes('caught up'); i++) { await new Promise((r) => setTimeout(r, 2500)); await refreshExtras() } // the server's last-event statistic lags a few seconds
      } catch (err) { errors.set(act === 'fix' ? id! : '__recheck', `${act === 'fix' ? 'The fix' : 'Recheck'} failed: ${(err as Error)?.message ?? err}`) }
      finally { busy = null }
    }
    render()
  })
  root.addEventListener('keydown', (e) => {
    const k = e as KeyboardEvent
    if (k.key === 'Escape' && open) { open = false; render(); focusLauncher(); k.stopPropagation(); return }
    const t = (k.target as HTMLElement)?.closest?.('[role=tab]') as HTMLElement | null
    if (t && ['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(k.key)) {
      const list = tabs().map(([x]) => x), i = list.indexOf(tab), n = k.key === 'Home' ? 0 : k.key === 'End' ? list.length - 1 : (i + (k.key === 'ArrowRight' ? 1 : -1) + list.length) % list.length
      tab = list[n]!; if (tab === 'journeys') void refreshExtras(); render(); focusTab(); k.preventDefault()
    }
  })

  const unsub = inst.subscribe(schedule)
  const attach = () => { if (!destroyed && !host.isConnected) document.body.appendChild(host) }
  if (document.body) attach(); else document.addEventListener('DOMContentLoaded', attach, { once: true })
  render(); void refreshExtras()
  return {
    open: () => { open = true; render(); focusTab() }, close: () => { open = false; render() }, refresh: async () => { await refreshExtras(); render() },
    destroy: () => { destroyed = true; unsub(); if (typeof scheduled === 'number' && scheduled > 1) cancelAnimationFrame?.(scheduled); host.remove() },
  }
}
