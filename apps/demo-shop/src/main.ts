import flagsmith from '@flagsmith/flagsmith'
import { diagnose, mountFlagscope } from 'flagscope'

interface Cfg { plantedDefects: boolean; enableEvents: boolean; eventsApiUrl: string; useExperimentFlag: boolean; metricName: string; envKey: string; apiUrl: string; metricEvents: string[] }
const params = new URLSearchParams(location.search)
// Lab/QA switches: ?force=<variant> shows a variant locally (NOT a Flagsmith evaluation; no events are sent), ?events=off sends no events.
const forced = ['standard', 'one_click'].includes(params.get('force') ?? '') ? params.get('force')! : null
const eventsOff = params.get('events') === 'off'
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
const rawIdentity = params.get('identity') ?? ''
// Identities come from the URL in this lab app, so accept only a strict charset.
let identity = /^[A-Za-z0-9_-]{1,64}$/.test(rawIdentity) ? rawIdentity : ''
let cfg: Cfg
const app = document.getElementById('app')!
let purchased = false

const getCfg = async (): Promise<Cfg> => (await fetch('/lab/config')).json()

const scope = mountFlagscope(flagsmith as any, {
  sdkVersion: '12.6.0', startOpen: params.get('scope') !== '0',
  // Recheck replays the user flow (page load + one purchase) so every stage gets fresh evidence.
  rerun: async () => { purchased = false; await boot(); document.getElementById('pay')?.click(); await new Promise((r) => setTimeout(r, 1500)) },
  serverEvidence: async () => { const r = await fetch('/lab/server-evidence'); if (!r.ok) throw new Error(`lab server answered ${r.status}`); return r.json() },
  journeys: async () => { const r = await fetch('/lab/journeys'); return r.ok ? r.json() : undefined },
  // Lab only: these buttons change this lab app's settings (and, for the variant name, the lab Flagsmith). They simulate what a developer would edit in code.
  applyFix: Object.fromEntries([
    ['exposure', 'Simulate fix: use getExperimentFlag'], ['variant-name', 'Simulate fix: name the variant in Flagsmith'], ['events-endpoint', 'Simulate fix: eventsApiUrl ends in /api/'],
    ['events-delivery', 'Simulate fix: eventsApiUrl ends in /api/'], ['metric-names', 'Simulate fix: match the metric name'],
  ].map(([id, label]) => [id, { label: label!, run: async () => { const r = await fetch(`/lab/fix/${id}`, { method: 'POST', headers: { 'X-Lab': '1' } }); if (!r.ok) throw new Error(`lab server answered ${r.status}`) } }])),
})
;(window as any).__flagscope = scope
;(window as any).__mountFlagscope = mountFlagscope // lab/QA only
;(window as any).__flagsmith = flagsmith // lab/QA only
;(window as any).__diagnose = diagnose // lab/QA only
performance.mark('flagscope-mounted')

async function boot() {
  cfg = await getCfg()
  if (eventsOff || forced) cfg.enableEvents = false
  scope.configure({ apiUrl: cfg.apiUrl, metricEvents: cfg.metricEvents })
  if (!identity) identity = (cfg as any).identities[params.get('as') === 'control' ? 'control' : 'variant']
  await flagsmith.init({
    environmentID: cfg.envKey, api: cfg.apiUrl, identity, fetch: scope.fetch as any,
    enableEvents: cfg.enableEvents,
    ...(cfg.enableEvents ? { eventProcessorConfig: { eventsApiUrl: cfg.eventsApiUrl, flushInterval: 4000 } } : {}),
  } as any)
  render()
}

function render() {
  // THE BUG LIVES HERE (lab): reading an experiment flag with getValue never records an exposure.
  const variant = cfg.useExperimentFlag ? (flagsmith as any).getExperimentFlag('checkout_flow')?.value : flagsmith.getValue('checkout_flow')
  const shown = forced ?? variant
  const oneClick = shown === 'one_click'
  const planted = cfg.plantedDefects && oneClick
  // PLANTED DEFECT (lab): the one_click variant renders an icon-only button with no accessible name.
  const label = planted ? '<span aria-hidden="true">→</span>' : oneClick ? 'Buy with 1 click' : 'Continue to payment'
  app.innerHTML = `<h1>Checkout</h1><div class="sub">Order #4821 · 2 items</div>
  <div class="grid"><div><div class="row"><span>Linen throw, oat</span><span>$84.00</span></div><div class="row"><span>Stoneware mug ×2</span><span>$36.00</span></div><div class="row total"><span>Total</span><span>$120.00</span></div></div>
  <div><button class="pay ${oneClick ? 'oneclick' : ''}" id="pay" data-testid="pay" data-variant="${oneClick ? 'one_click' : 'standard'}" data-assignment="${forced ? 'forced' : 'natural'}">${label}</button>${planted ? '<div class="promo" data-testid="promo">Free returns on your first order. Tap to learn more.</div>' : ''}<div class="ship">Free shipping over $100</div><div id="result"></div></div></div>
  <div class="lab" data-testid="lab-note">identity ${esc(identity)} · variant shown: ${oneClick ? 'one_click' : 'standard'}${forced ? ' (FORCED locally, not a Flagsmith evaluation; no events sent)' : ''} · synthetic lab app</div>`
  document.getElementById('pay')!.addEventListener('click', async () => {
    if (purchased) return
    purchased = true
    app.dataset.orders = String(Number(app.dataset.orders ?? 0) + 1) // real side effect counter (journeys assert on it)
    if (cfg.enableEvents) { flagsmith.trackEvent(cfg.metricName, { value: 120 } as any); await flagsmith.flushEvents() }
    document.getElementById('result')!.innerHTML = '<div class="done" data-testid="done">Order placed. Thank you.</div>'
  })
}

if (params.get('scope') === 'off') scope.destroy()
boot().catch((e) => { app.innerHTML = `<p class="sub">Failed to boot: ${esc(e?.message ?? e)}</p>` })
