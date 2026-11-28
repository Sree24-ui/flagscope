import { diagnose, summarise } from '../doctor'
import type { Instrument } from '../instrument'
import type { Finding, ServerEvidence, Snapshot, Status } from '../types'
import { STYLES } from './styles'

export interface JourneyCell { persona: string; variant: string; assignment: 'natural' | 'forced'; status: 'pass' | 'fail'; ms: number; reason?: string; reproduce?: string; screenshot?: string; steps?: { name: string; ok: boolean; ms: number }[] }
export interface JourneyReport { generatedAt: string; synthetic: true; cells: JourneyCell[]; note?: string }

export interface OverlayOptions {
  /** Called by the Recheck button: re-exercise the code path (e.g. re-render the page) after the instrument was reset. */
  rerun?: () => Promise<void> | void
  /** Lab-only. When present, a failing check with a matching entry gets an "Apply fix" button that performs the real fix. */
  applyFix?: Record<string, { label: string; run: () => Promise<void> }>
  /** Optional admin-API evidence (warehouse). Never fetched from the browser by Flagscope itself. */
  serverEvidence?: () => Promise<ServerEvidence | undefined>
  journeys?: () => Promise<JourneyReport | undefined>
  startOpen?: boolean
}

type Tab = 'flags' | 'experiments' | 'events' | 'doctor' | 'journeys'
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
const md = (t: string) => esc(t).replace(/`([^`]+)`/g, '<code>$1</code>')
const ICON: Record<string, string> = {
  fail: '<svg class="i st" viewBox="0 0 24 24" style="color:var(--fail)"><circle cx="12" cy="12" r="9"/><path d="M9 9l6 6M15 9l-6 6"/></svg>',
  warn: '<svg class="i st" viewBox="0 0 24 24" style="color:var(--warn)"><path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17.5v.01"/></svg>',
  pass: '<svg class="i st" viewBox="0 0 24 24" style="color:var(--ok)"><circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.7 2.7L16 9.5"/></svg>',
  unknown: '<svg class="i st" viewBox="0 0 24 24" style="color:var(--mute)"><circle cx="12" cy="12" r="9" stroke-dasharray="3 3"/><path d="M12 8v5M12 16.5v.01"/></svg>',
  close: '<svg class="i" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  expand: '<svg class="i" viewBox="0 0 24 24"><path d="M9 4H4v5M15 20h5v-5M4 4l6 6M20 20l-6-6"/></svg>',
}
const BADGE: Record<Status, [string, string]> = { fail: ['b-fail', 'Failing'], warn: ['b-warn', 'Warning'], pass: ['b-ok', 'No problem observed'], unknown: ['b-none', 'Not observable yet'] }
const PIPE: [string, string][] = [['Init', 'events-enabled'], ['Identity', 'identity'], ['Exposure', 'exposure'], ['Variant', 'variant-name'], ['Endpoint', 'events-endpoint'], ['Delivery', 'events-delivery'], ['Stored', 'warehouse'], ['Metric', 'metric-names']]
const COLOR: Record<Status, string> = { fail: 'var(--fail)', warn: 'var(--warn)', pass: 'var(--ok)', unknown: 'var(--mute)' }
const ago = (now: number, at: number) => `${Math.max(0, Math.round((now - at) / 1000))}s ago`

export function mountOverlay(inst: Instrument, opts: OverlayOptions = {}) {
  const host = document.createElement('div')
  host.setAttribute('data-flagscope', '')
  const root = host.attachShadow({ mode: 'open' })
  document.body.appendChild(host)
  let open = !!opts.startOpen, wide = false, tab: Tab = 'doctor', openCheck: string | null = null, busy: string | null = null
  let server: ServerEvidence | undefined
  let report: JourneyReport | undefined
  let pulseKey = ''

  const snap = (): Snapshot => ({ ...inst.snapshot(), server })
  const findings = () => diagnose(snap())

  function pipelineSVG(fs: Finding[]) {
    const st = (id: string) => fs.find((f) => f.id === id)?.status ?? 'unknown'
    const W = 440, y = 38, step = (W - 40) / (PIPE.length - 1)
    const firstBad = PIPE.findIndex(([, id]) => st(id) === 'fail')
    const stop = firstBad === -1 ? PIPE.length - 1 : firstBad
    const x = (i: number) => 20 + i * step
    const len = Math.round(x(stop) - x(0))
    const nodes = PIPE.map(([label, id], i) => { const s = st(id); const bad = s === 'fail'; return `<g><circle cx="${x(i)}" cy="${y}" r="7" fill="${s === 'unknown' ? 'var(--panel)' : COLOR[s]}" stroke="${COLOR[s]}" stroke-width="2" ${s === 'unknown' ? 'stroke-dasharray="3 3"' : ''}/><text x="${x(i)}" y="${y + 26}" text-anchor="middle" class="${bad ? 'lbl-bad' : 'lbl-ok'}">${label}</text></g>` }).join('')
    const key = fs.map((f) => f.id + f.status).join()
    const anim = key !== pulseKey ? 'pulse' : ''
    pulseKey = key
    return `<svg viewBox="0 0 ${W} 84" role="img" aria-label="Pipeline: ${firstBad === -1 ? 'no failing stage observed' : 'stops at ' + PIPE[firstBad]![0]}"><line x1="${x(0)}" y1="${y}" x2="${x(PIPE.length - 1)}" y2="${y}" stroke="var(--line)" stroke-width="2"/><line class="${anim}" style="--len:${len}" x1="${x(0)}" y1="${y}" x2="${x(stop)}" y2="${y}" stroke="${firstBad === -1 ? 'var(--ok)' : 'var(--fail)'}" stroke-width="2.5" stroke-linecap="round"/>${nodes}</svg>`
  }

  function viewDoctor(): string {
    const fs = findings(), t = summarise(fs)
    const verdict = t.fail ? `<p class="verdict"><em>${t.fail} problem${t.fail > 1 ? 's' : ''}</em> would keep this experiment from recording clean data.</p>` : t.pass && !t.warn ? `<p class="verdict good">No problem <em>observed</em> in this session.</p>` : `<p class="verdict">Nothing failing yet; ${t.unknown} check${t.unknown === 1 ? '' : 's'} still have no evidence.</p>`
    const items = fs.map((f) => {
      const [bc, bl] = BADGE[f.status]
      const fixBtn = f.status === 'fail' && opts.applyFix?.[f.id] ? `<button class="btn pri" data-act="fix" data-id="${f.id}" ${busy ? 'disabled' : ''}>${busy === f.id ? '<span class="spin"></span>' : ''}${esc(opts.applyFix[f.id]!.label)}</button>` : ''
      return `<li class="check ${openCheck === f.id ? 'open' : ''}"><button class="hd" data-act="toggle" data-id="${f.id}" aria-expanded="${openCheck === f.id}">${ICON[f.status]}<span><span class="ttl">${esc(f.title)}: ${md(f.what)}</span>${f.evidence[0] ? `<span class="ev" style="display:block">${esc(f.evidence[0])}</span>` : ''}</span><span class="badge ${bc}">${bl}</span></button>
      <div class="detail"><dl><dt>Why it matters</dt><dd>${md(f.why)}</dd><dt>Where</dt><dd>${md(f.where)}</dd><dt>Evidence</dt><dd>${f.evidence.length ? f.evidence.map((e) => `<div class="mono">${esc(e)}</div>`).join('') : '<span class="note">None yet. Flagscope will not guess.</span>'}</dd><dt>Reproduce</dt><dd>${md(f.repro)}</dd><dt>Fix</dt><dd>${md(f.fix)}</dd></dl><div class="actions">${fixBtn}</div></div></li>`
    }).join('')
    const cap = firstFail(fs) ? `Signal stops at <b>${esc(firstFail(fs)!)}</b>.` : 'No failing stage observed.'
    return `${verdict}<p class="lede">Based only on what this page did: real SDK calls and real HTTP responses. "No problem observed" is not proof that data was stored; the Stored stage needs admin-API evidence.</p>
    <div class="pipe">${pipelineSVG(fs)}<div class="pipe-cap"><span>${cap}</span><button data-act="recheck">${busy === 'recheck' ? 'Rechecking…' : 'Recheck'}</button></div></div>
    <div class="tally"><span><i class="dot" style="background:var(--fail)"></i>${t.fail} failing</span><span><i class="dot" style="background:var(--warn)"></i>${t.warn} warning</span><span><i class="dot" style="background:var(--ok)"></i>${t.pass} no problem observed</span><span><i class="dot" style="background:var(--mute)"></i>${t.unknown} not observable yet</span></div>
    <ul class="checks">${items}</ul>`
  }
  const firstFail = (fs: Finding[]) => PIPE.find(([, id]) => fs.find((f) => f.id === id)?.status === 'fail')?.[0]

  function viewFlags(): string {
    const s = snap()
    if (!s.flags.length) return '<p class="lede">No flags loaded yet.</p>'
    const rows = s.flags.map((f) => `<tr><td><b>${esc(f.name)}</b></td><td>${f.enabled ? '<span class="badge b-ok">on</span>' : '<span class="badge b-none">off</span>'}</td><td class="mono">${esc(JSON.stringify(f.value))}</td><td class="mono">${esc(f.variant ?? '—')}</td><td>${f.experiment ? `<span class="badge ${f.experiment.inExperiment ? 'b-brand' : 'b-none'}">${f.experiment.inExperiment ? 'enrolled' : 'not enrolled'}</span>` : ''}</td></tr>`).join('')
    return `<table class="tbl"><thead><tr><th>Flag</th><th>State</th><th>Value</th><th>Variant</th><th>Experiment</th></tr></thead><tbody>${rows}</tbody></table><p class="note" style="margin-top:12px">Identity: <span class="mono">${esc(s.identity ?? 'none')}</span>. Read-only: Flagscope never changes flags.</p>`
  }

  function viewExperiments(): string {
    const s = snap(), fs = findings()
    const exps = s.flags.filter((f) => f.experiment)
    if (!exps.length) return '<p class="lede">No flag for this identity belongs to an experiment. Without an identity, Flagsmith returns no experiment data.</p>'
    const ex = fs.find((f) => f.id === 'exposure')!
    return exps.map((f) => `<h2 class="t">${esc(f.experiment!.name)}</h2><dl class="kv"><dt>Flag</dt><dd class="mono">${esc(f.name)}</dd><dt>Enrollment</dt><dd>${f.experiment!.inExperiment ? 'Enrolled (server says <code>inExperiment</code>)' : 'Not enrolled'}</dd><dt>Variant</dt><dd class="mono">${esc(f.variant ?? 'none (no name set)')}</dd><dt>Exposure</dt><dd><span class="badge ${BADGE[ex.status][0]}">${BADGE[ex.status][1]}</span> ${md(ex.what)}</dd></dl>`).join('') + '<p class="note" style="margin-top:14px">A variant value alone does not prove enrollment or a recorded exposure; Flagscope shows both separately.</p>'
  }

  function viewEvents(): string {
    const s = snap()
    const ev = s.http.filter((h) => h.kind === 'events')
    const tracked = s.calls.filter((c) => c.api === 'trackEvent' || c.api === 'trackExposureEvent' || c.api === 'getExperimentFlag')
    const ok = ev.filter((e) => e.status && e.status < 300).reduce((n, e) => n + (e.events?.length ?? 0), 0)
    const rows = [...ev].reverse().map((e) => `<div class="ev-row"><span class="tm">${ago(s.now, e.at)}</span><span class="nm">${esc((e.events ?? []).map((x) => x.event).join(', ') || 'events request')}<span class="id">${esc(e.url)}</span></span><span class="badge ${e.status && e.status < 300 ? 'b-ok' : 'b-fail'}">${esc(e.status ?? e.error ?? '…')}</span></div>`).join('')
    return `<div class="buf"><span>SDK calls <b>${tracked.length}</b></span><span>Accepted by endpoint <b>${ok}</b></span><span class="note">accepted ≠ stored in warehouse</span></div><div class="feed">${rows || '<p class="lede">No events request yet. Flush with <code>flagsmith.flushEvents()</code>.</p>'}</div>`
  }

  function viewJourneys(): string {
    if (!report) return '<p class="lede">No journey report loaded. Run <code>npm run journeys -w apps/demo-shop</code>, then reopen this tab.</p>'
    const personas = [...new Set(report.cells.map((c) => c.persona))], variants = [...new Set(report.cells.map((c) => c.variant))]
    const cell = (p: string, v: string) => { const c = report!.cells.find((x) => x.persona === p && x.variant === v); if (!c) return '<td><span class="note">—</span></td>'; return `<td><div class="cell">${ICON[c.status === 'pass' ? 'pass' : 'fail']}<span>${c.status}<small>${c.assignment} · ${c.ms} ms</small></span></div></td>` }
    const fails = report.cells.filter((c) => c.status === 'fail')
    return `<p class="lede">Synthetic browser journeys (Playwright). Pre-launch QA only: this says whether a flow worked for scripted users, never how real users convert. Generated ${esc(report.generatedAt)}.</p><table class="matrix"><thead><tr><th>Persona</th>${variants.map((v) => `<th>${esc(v)}</th>`).join('')}</tr></thead><tbody>${personas.map((p) => `<tr><td class="p">${esc(p)}</td>${variants.map((v) => cell(p, v)).join('')}</tr>`).join('')}</tbody></table>${fails.map((c) => `<h2 class="t">${esc(c.persona)} × ${esc(c.variant)} failed</h2><div class="code-line">${esc(c.reason ?? '')}</div>${c.steps ? `<ol class="steps">${c.steps.map((s, i) => `<li class="${s.ok ? '' : 'bad'}"><span class="n">${i + 1}</span><span>${esc(s.name)}</span><span class="ms">${s.ms} ms</span></li>`).join('')}</ol>` : ''}${c.screenshot ? `<img alt="failure screenshot" src="${esc(c.screenshot)}" style="max-width:100%;border-radius:8px;margin-top:10px">` : ''}${c.reproduce ? `<div class="code-line" style="margin-top:10px">${esc(c.reproduce)}</div>` : ''}`).join('')}`
  }

  function render() {
    const fs = findings(), t = summarise(fs)
    const count = t.fail
    const tabs: [Tab, string][] = [['flags', 'Flags'], ['experiments', 'Experiments'], ['events', 'Events'], ['doctor', 'Doctor'], ['journeys', 'Journeys']]
    const body = { flags: viewFlags, experiments: viewExperiments, events: viewEvents, doctor: viewDoctor, journeys: viewJourneys }[tab]()
    root.innerHTML = `<style>${STYLES}</style>${open ? `<aside class="fs ${wide ? 'wide' : ''}" role="dialog" aria-label="Flagscope"><div class="fs-head"><span class="wordmark">Flagscope</span><span class="chip mono">SDK ${esc(snap().sdkVersion ?? '?')}</span><span class="sp"></span><button class="ibtn" data-act="wide" aria-label="Toggle wide view">${ICON.expand}</button><button class="ibtn" data-act="close" aria-label="Close">${ICON.close}</button></div>
      <div class="tabs" role="tablist">${tabs.map(([k, l]) => `<button class="tab" role="tab" aria-selected="${tab === k}" data-act="tab" data-id="${k}"><span class="lb">${l}</span>${k === 'doctor' ? `<span class="n ${count ? '' : 'ok'}">${count || '✓'}</span>` : ''}</button>`).join('')}</div>
      <div class="fs-body">${body}</div><div class="fs-foot">Observed in this page only. Credentials are never read or shown.</div></aside>` : `<button class="launch" data-act="open" aria-label="Open Flagscope">Flagscope <span class="n ${count ? '' : 'ok'}">${count || '✓'}</span></button>`}`
  }

  async function refreshExtras() {
    try { server = await opts.serverEvidence?.() } catch { server = undefined }
    try { report = await opts.journeys?.() } catch { report = undefined }
  }

  root.addEventListener('click', async (e) => {
    const el = (e.target as HTMLElement).closest('[data-act]') as HTMLElement | null
    if (!el) return
    const act = el.dataset.act, id = el.dataset.id
    if (act === 'open') { open = true; await refreshExtras() }
    else if (act === 'close') open = false
    else if (act === 'wide') wide = !wide
    else if (act === 'tab') { tab = id as Tab; if (tab === 'journeys') await refreshExtras() }
    else if (act === 'toggle') openCheck = openCheck === id ? null : id!
    else if (act === 'recheck' && !busy) { busy = 'recheck'; render(); inst.reset(); await opts.rerun?.(); await refreshExtras(); busy = null }
    else if (act === 'fix' && id && !busy) { busy = id; render(); try { await opts.applyFix?.[id]?.run(); inst.reset(); await opts.rerun?.(); await refreshExtras() } finally { busy = null } }
    render()
  })

  const unsub = inst.subscribe(() => { if (!busy) queueMicrotask(render) })
  refreshExtras().then(render)
  render()
  return { open: () => { open = true; render() }, close: () => { open = false; render() }, refresh: async () => { await refreshExtras(); render() }, destroy: () => { unsub(); host.remove() } }
}
