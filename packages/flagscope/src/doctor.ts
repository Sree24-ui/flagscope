import type { CallRecord, Finding, HttpRecord, Snapshot, Status } from './types'

const CLOUD_EVENTS_HOST = 'events.api.flagsmith.com'
const DEFAULT_FLUSH_MS = 10_000 // SDK default eventProcessorConfig.flushInterval

const host = (u?: string) => { try { return new URL(u ?? '').host } catch { return '' } }
const isFlagsmithCloud = (h: string) => /(^|\.)flagsmith\.com$/.test(h.replace(/:\d+$/, ''))
const eventsOf = (s: Snapshot) => s.http.filter((h) => h.kind === 'events').sort((a, b) => a.at - b.at || a.id - b.id)
const accepted = (e: HttpRecord) => e.status !== undefined && e.status >= 200 && e.status < 300
const experimentFlags = (s: Snapshot) => s.flags.filter((f) => f.experiment?.inExperiment && f.enabled)
const flagKey = (n: unknown) => String(n ?? '').toLowerCase().replace(/ /g, '_') // the SDK normalises names this way
const ok = (c: CallRecord) => !c.error
const n = (c: CallRecord) => c.count ?? 1
const show = (v: unknown) => (v === undefined ? '(none)' : JSON.stringify(v))
const outcome = (e: HttpRecord) => e.status ?? (e.errorName === 'AbortError' ? 'timed out' : e.error) ?? 'no response'
const line = (e: HttpRecord) => `${e.method} ${e.url} -> ${outcome(e)}`
const plural = (k: number, w: string) => `${k} ${w}${k === 1 ? '' : 's'}`

const f = (id: string, status: Status, title: string, body: Omit<Finding, 'id' | 'status' | 'title'>): Finding => ({ id, status, title, ...body })

/** The flags API base, always with a trailing slash; '' when unknown. Relative URLs resolve against the page. */
function apiBase(s: Snapshot): string {
  if (!s.apiUrl) return ''
  try { const base = typeof location !== 'undefined' ? location.href : undefined; const u = new URL(s.apiUrl, base); return u.href.endsWith('/') ? u.href : u.href + '/' } catch { return '' }
}

function lev(a: string, b: string) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) d[0]![j] = j
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1))
  return d[a.length]![b.length]!
}

export function checkEventsEnabled(s: Snapshot): Finding {
  const exp = s.flags.filter((x) => x.experiment)
  if (s.eventsEnabled) return f('events-enabled', 'pass', 'Events pipeline', { what: 'The events pipeline is on (`flagsmith.eventsEnabled` is true).', why: 'Without it, exposures and conversions are never recorded.', where: '`flagsmith.init({ enableEvents })`', evidence: ['flagsmith.eventsEnabled === true'], repro: 'Read `flagsmith.eventsEnabled` after init.', fix: 'None needed.' })
  if (exp.length) return f('events-enabled', 'fail', 'Events pipeline', { what: `The events pipeline is off, but ${exp.map((x) => x.name).join(', ')} belongs to an experiment.`, why: 'With `enableEvents` unset, `getExperimentFlag` degrades to a plain flag read and `trackEvent` is a no-op. The experiment records nothing and nothing warns you.', where: '`flagsmith.init({ ... })` in your app bootstrap', evidence: ['flagsmith.eventsEnabled === false', `experiment flags: ${exp.map((x) => `${x.name} (experiment "${x.experiment!.name}")`).join(', ')}`], repro: 'Call `flagsmith.trackEvent("x")` and watch the Network tab: no request is made.', fix: 'Pass `enableEvents: true` (and `eventProcessorConfig.eventsApiUrl` when self-hosting) to `flagsmith.init`.' })
  return f('events-enabled', 'unknown', 'Events pipeline', { what: 'The events pipeline is off and no experiment flag has been seen for this identity yet.', why: 'Only matters if you run an experiment.', where: '`flagsmith.init({ enableEvents })`', evidence: [], repro: 'Re-run after the flags have loaded for an identity.', fix: 'Pass `enableEvents: true` before using experiments.' })
}

export function checkEventsEndpoint(s: Snapshot): Finding {
  const ev = eventsOf(s)
  const base = { why: 'Events must reach the server that owns your experiment. SDKs send them to Flagsmith Cloud by default, even when flags come from your own server.', where: '`eventProcessorConfig.eventsApiUrl` in `flagsmith.init`', repro: 'Open the Network tab and filter for `v1/events`.' }
  if (!ev.length) return f('events-endpoint', 'unknown', 'Events endpoint', { ...base, what: 'No events request has been observed yet, so the destination is unknown.', evidence: [], fix: 'Trigger a flush (`await flagsmith.flushEvents()`) and re-check. Pass `scope.fetch` as `fetch` in init so requests can be observed.' })
  const api = apiBase(s), apiHost = host(api)
  const dests = [...new Set(ev.map((e) => host(e.url)))]
  const ev3 = ev.slice(-3).map(line)
  if (!apiHost) return f('events-endpoint', 'unknown', 'Events endpoint', { ...base, what: `Events go to ${dests.join(', ') || 'an unknown host'}, but Flagscope does not know your flags API URL, so it cannot say whether that is right.`, evidence: ev3, fix: 'Pass `apiUrl` (the `api` you give `flagsmith.init`) to `mountFlagscope`, or pass `scope.fetch` so it can be inferred from the first flags request.' })
  if (dests.includes(CLOUD_EVENTS_HOST) && !isFlagsmithCloud(apiHost)) return f('events-endpoint', 'fail', 'Events endpoint', { ...base, what: `Flags come from ${apiHost}, but events are sent to Flagsmith Cloud (${CLOUD_EVENTS_HOST}).`, evidence: ev.map(line), fix: 'Set `eventProcessorConfig.eventsApiUrl` to your Flagsmith API URL ending in `/api/` (Flagsmith-database warehouse) or to your ingestion service URL.' })
  const expectedPath = (() => { try { return new URL('events', api).pathname } catch { return '' } })()
  const sameHostWrongPath = expectedPath ? ev.filter((e) => host(e.url) === apiHost && (() => { try { return new URL(e.url).pathname !== expectedPath } catch { return false } })()) : []
  if (sameHostWrongPath.length) return f('events-endpoint', 'fail', 'Events endpoint', { ...base, what: `Events go to ${new URL(sameHostWrongPath[0]!.url).pathname} on the flags server, but that server receives them at ${expectedPath}.`, evidence: sameHostWrongPath.slice(0, 2).map(line), fix: 'The SDK appends v1/events itself, so set eventProcessorConfig.eventsApiUrl to the flags server URL ending in /api/.' })
  if (!dests.includes(apiHost) && !(isFlagsmithCloud(apiHost) && dests.every(isFlagsmithCloud))) return f('events-endpoint', 'warn', 'Events endpoint', { ...base, what: `Events go to ${dests.join(', ')}, not to the flags host ${apiHost}.`, evidence: ev.map(line), fix: 'Fine if that is your ingestion service. Otherwise point `eventsApiUrl` at your Flagsmith API URL ending in `/api/`.' })
  return f('events-endpoint', 'pass', 'Events endpoint', { ...base, what: `Events are sent to ${dests.join(', ')}.`, evidence: ev3, fix: 'None needed.' })
}

/** Mirrors what SDK 12.6.0 does with each response (verified, see docs/VERIFIED.md). */
type Delivery = 'ok' | 'refused' | 'wrongpath' | 'dropped' | 'kept' | 'unexpected'
function classify(e: HttpRecord): Delivery {
  if (e.status === undefined) return 'kept' // network error / timeout: retried 3x, then the batch is kept for the next flush
  if (e.status >= 200 && e.status < 300) return 'ok'
  if (e.status === 401 || e.status === 403) return 'refused'
  if (e.status === 404 || e.status === 405) return 'wrongpath'
  if ([408, 429, 502, 503, 504].includes(e.status)) return 'kept'
  if (e.status >= 400) return 'dropped' // other 4xx and 5xx: retried (5xx) then dropped
  return 'unexpected'
}
export function checkEventsDelivery(s: Snapshot): Finding {
  const ev = eventsOf(s)
  const base = { where: 'Events request / the Flagsmith events endpoint', repro: 'Network tab: filter `v1/events`, inspect status codes.' }
  if (!ev.length) return f('events-delivery', 'unknown', 'Event delivery', { ...base, what: 'No events request has been observed.', why: 'Delivery can only be judged from real responses.', evidence: [], fix: 'Trigger an exposure or `trackEvent` then `flushEvents()`.' })
  const last = ev[ev.length - 1]!, kind = classify(last), recent = ev.slice(-3).map(line)
  const earlier = ev.slice(0, -1).filter((e) => classify(e) !== 'ok')
  const withHistory = (what: string) => (kind === 'ok' && earlier.length ? `${what} (${plural(earlier.length, 'earlier request')} failed: ${[...new Set(earlier.map(outcome))].join(', ')})` : what)
  switch (kind) {
    case 'ok': return f('events-delivery', 'pass', 'Event delivery', { ...base, what: withHistory('The events endpoint accepted the SDK\'s latest request (HTTP 2xx). Accepted does not prove the warehouse stored it.'), why: 'Storage is only observable server-side; see the warehouse check.', evidence: recent, fix: 'None needed.' })
    case 'refused': return f('events-delivery', 'fail', 'Event delivery', { ...base, what: `The events endpoint refused the environment key (HTTP ${last.status}). The SDK stops tracking after this, silently.`, why: 'On a 401/403 the SDK drops the buffered events and disables event tracking until the page reloads. Nothing appears in the UI.', evidence: recent, fix: 'Send events to the server that issued the key: set `eventProcessorConfig.eventsApiUrl` correctly, then reload.' })
    case 'wrongpath': return f('events-delivery', 'fail', 'Event delivery', { ...base, what: `The events URL answered HTTP ${last.status}: the path is wrong, and the SDK dropped the batch.`, why: 'Other 4xx responses are treated as rejected and the batch is discarded without retry.', evidence: recent, fix: 'The SDK appends `v1/events` itself: `eventsApiUrl` must end with `/api/` for the Flagsmith-database warehouse.' })
    case 'dropped': return f('events-delivery', 'fail', 'Event delivery', { ...base, what: `The events endpoint answered HTTP ${last.status}. ${last.status! >= 500 ? 'The SDK retried up to 3 times, then dropped the batch.' : 'The SDK drops a rejected batch and does not retry it.'}`, why: last.status! >= 500 ? 'A server error that is not 502/503/504 is not treated as temporary, so those events are lost.' : 'Flagsmith refuses malformed batches: wrong types, timestamps older than 10 days or more than 24 h ahead, or a body over 2 MiB.', evidence: recent, fix: last.status! >= 500 ? 'Check the Flagsmith API logs for the failing request.' : 'Inspect the request body in the Network tab and the response text; fix the event payload.' })
    case 'kept': return f('events-delivery', 'warn', 'Event delivery', { ...base, what: last.status === undefined ? `The latest events request did not complete (${outcome(last)}). The SDK retried up to 3 times and keeps the batch for the next flush.` : `The latest events request got HTTP ${last.status}, a temporary failure. The SDK retries and keeps the batch for the next flush.`, why: 'Events may be delayed or lost if the page closes first.', evidence: recent, fix: 'Check that the events endpoint is reachable from the browser (CORS, TLS, network, rate limits).' })
    default: return f('events-delivery', 'warn', 'Event delivery', { ...base, what: 'The events endpoint answered with a status Flagscope does not recognise as success.', why: 'Only HTTP 2xx means the batch was accepted.', evidence: recent, fix: 'Check the response in the Network tab; redirects (3xx) usually mean a wrong URL or proxy.' })
  }
}

export function checkExposure(s: Snapshot): Finding {
  const exps = experimentFlags(s)
  const base = { why: 'Only `getExperimentFlag` / `trackExposureEvent` record `$flag_exposure`, and only when events are on, an identity is set, the flag is enabled, the identity is enrolled and the flags came from the server. `getValue` and `hasFeature` never record one.', where: 'Wherever your code reads the experiment flag' }
  if (!exps.length) return f('exposure', 'unknown', 'Exposure recording', { ...base, what: 'No enabled flag for this identity is in a running experiment, so there is nothing to record.', evidence: [], repro: 'Identify a user who is enrolled, then re-check.', fix: 'Make sure an identity is set and the experiment is started.' })
  const evs = eventsOf(s)
  const rows = exps.map((x) => {
    const k = flagKey(x.name), mine = (c: CallRecord) => ok(c) && flagKey(c.name) === k
    const reads = s.calls.filter((c) => mine(c) && (c.api === 'getValue' || c.api === 'hasFeature'))
    const expCalls = s.calls.filter((c) => mine(c) && (c.api === 'getExperimentFlag' || c.api === 'trackExposureEvent'))
    const sent = evs.some((e) => accepted(e) && e.events?.some((ev) => ev.event === '$flag_exposure' && flagKey(ev.feature_name) === k && (!s.identity || ev.identifier === s.identity)))
    const lastCall = Math.max(0, ...expCalls.map((c) => c.at))
    const flushedAfter = evs.some((e) => accepted(e) && e.at >= lastCall && lastCall > 0)
    return { x, reads, expCalls, sent, skipped: !sent && expCalls.length > 0 && flushedAfter }
  })
  const lost = (s.dropped?.calls ?? 0) > 0
  const bad = rows.filter((r) => r.reads.length && !r.expCalls.length && !r.sent)
  if (bad.length && !lost) return f('exposure', 'fail', 'Exposure recording', { ...base, what: `${bad.map((r) => r.x.name).join(', ')} is read with ${[...new Set(bad.flatMap((r) => r.reads.map((c) => c.api)))].join('/')} but never with getExperimentFlag. No exposure is recorded.`, evidence: bad.map((r) => `${r.x.name}: ${plural(r.reads.reduce((a, c) => a + n(c), 0), `${r.reads[0]!.api}() call`)}, 0 getExperimentFlag() calls`), repro: 'Call `flagsmith.getValue(flag)` then `flush`: the events request has no `$flag_exposure`.', fix: 'Replace `flagsmith.getValue(name)` with `flagsmith.getExperimentFlag(name)` (it returns the flag object; use `.value`).' })
  const skipped = rows.filter((r) => r.skipped)
  if (skipped.length) return f('exposure', 'warn', 'Exposure recording', { ...base, what: `getExperimentFlag was called for ${skipped.map((r) => r.x.name).join(', ')}, and events were delivered afterwards, but none carried a \`$flag_exposure\` for this identity.`, evidence: skipped.map((r) => `${r.x.name}: getExperimentFlag called ${n(r.expCalls[0]!)}x, no matching exposure in accepted batches`), repro: 'Compare the `v1/events` bodies with the getExperimentFlag call times.', fix: 'The SDK skips the exposure when flags came from cache/defaults instead of the server, or when the same exposure was already sent this page load (it de-duplicates). Reload with a fresh identity to re-test.' })
  if (rows.every((r) => r.sent)) return f('exposure', 'pass', 'Exposure recording', { ...base, what: 'A `$flag_exposure` event for the current identity was delivered for every experiment flag in use.', evidence: rows.map((r) => `${r.x.name}: $flag_exposure accepted (HTTP 2xx) for ${s.identity ?? 'this identity'}`), repro: 'Network tab: the `v1/events` body contains `$flag_exposure`.', fix: 'None needed.' })
  const missing = rows.filter((r) => !r.sent)
  return f('exposure', 'unknown', 'Exposure recording', { ...base, what: `No delivered exposure yet for ${missing.map((r) => r.x.name).join(', ')}${lost ? ' (some observations were evicted, so absence is not conclusive)' : ''}.`, evidence: [], repro: 'Read the flag with getExperimentFlag, flush, re-check.', fix: 'Call `getExperimentFlag` where the variant is used, then `flushEvents()`.' })
}

export function checkVariantName(s: Snapshot): Finding {
  const exps = experimentFlags(s)
  const base = { why: 'Results are split by variant name. A variant with no name is served normally, but its exposure is stored with an empty value and the experiment cannot attribute outcomes to it.', where: 'Flagsmith: the multivariate option\'s `key` (feature -> value options)' }
  const bad = exps.filter((x) => x.variant === null || x.variant === undefined || x.variant === '')
  const emptyExposure = eventsOf(s).flatMap((e) => (e.events ?? []).filter((ev) => ev.event === '$flag_exposure' && (ev.value === null || ev.value === '')))
  if (bad.length || emptyExposure.length) return f('variant-name', 'fail', 'Variation names', { ...base, what: `${bad.map((x) => x.name).join(', ') || 'An experiment flag'} is served with no variant name (value ${bad.map((x) => show(x.value)).join(', ') || 'unknown'}).`, evidence: [...bad.map((x) => `${x.name}: variant=${show(x.variant)}, value=${show(x.value)}, inExperiment=true`), ...emptyExposure.slice(0, 2).map((e) => `$flag_exposure sent for ${e.feature_name} with an empty value`)], repro: 'Identify a user bucketed into the non-control variant and inspect `flagsmith.getAllFlags()`: `variant` is null.', fix: 'Set a `key` on the multivariate option (PUT /api/v1/projects/<p>/features/<f>/mv-options/<o>/ with {"key":"<name>", ...}), then re-check.' })
  if (exps.length) return f('variant-name', 'pass', 'Variation names', { ...base, what: 'Every enabled experiment flag in use has a variant name.', evidence: exps.map((x) => `${x.name}: variant=${show(x.variant)}`), repro: 'Inspect `flagsmith.getAllFlags()`.', fix: 'None needed.' })
  return f('variant-name', 'unknown', 'Variation names', { ...base, what: 'No enabled experiment flag seen yet for this identity.', evidence: [], repro: 'Identify a user and re-check.', fix: 'None until an experiment is running.' })
}

export function checkIdentity(s: Snapshot): Finding {
  const base = { why: 'Experiments assign variants per identity. Without one, `getExperimentFlag` returns the plain flag and records no exposure.', where: '`flagsmith.init({ identity })` / `flagsmith.identify()`' }
  // judge the LATEST getExperimentFlag per flag: a call made before identify() must not fail the page forever
  const latest = new Map<string, CallRecord>()
  for (const c of s.calls.filter((c) => c.api === 'getExperimentFlag' && ok(c))) { const k = flagKey(c.name); const p = latest.get(k); if (!p || c.at >= p.at) latest.set(k, c) }
  const noId = [...latest.values()].filter((c) => !c.identity)
  if (noId.length) return f('identity', 'fail', 'Identity', { ...base, what: `getExperimentFlag(${show(noId[0]!.name ?? '(no name)')}) was last called with no identity set.`, evidence: noId.slice(0, 3).map((c) => `getExperimentFlag("${c.name ?? '(no name)'}") with identity=null`), repro: 'Call getExperimentFlag before identify().', fix: 'Pass `identity` to init or call `await flagsmith.identify(userId)` first. For anonymous visitors use a stable generated id.' })
  if (s.identity) return f('identity', 'pass', 'Identity', { ...base, what: 'An identity is set.', evidence: [`identity=${s.identity}`], repro: 'Inspect the identity on the SDK.', fix: 'None needed.' })
  return f('identity', 'unknown', 'Identity', { ...base, what: 'No identity is set and no experiment call has been seen.', evidence: [], repro: 'Re-check after the first experiment read.', fix: 'Set an identity before reading experiment flags.' })
}

export function checkMetricNames(s: Snapshot): Finding {
  const metrics = s.metricEvents?.length ? s.metricEvents : s.server?.metricEvents?.length ? s.server.metricEvents : undefined
  const base = { why: 'A metric only counts events whose name matches its event name exactly (case-sensitive). The events API accepts any name, so a mismatch fails silently.', where: 'Your `trackEvent("<name>")` calls vs Flagsmith -> Metrics -> event name' }
  const sent = [...new Set(s.calls.filter((c) => c.api === 'trackEvent' && c.name && ok(c)).map((c) => c.name!))]
  if (!metrics?.length) return f('metric-names', 'unknown', 'Metric event names', { ...base, what: 'Flagscope does not know which event names your metrics expect.', evidence: [], repro: 'List metric event names in Flagsmith -> Metrics.', fix: 'Pass `metricEvents: [...]` to mountFlagscope (or `serverEvidence` with the metric list).' })
  const unmatched = sent.filter((x) => !metrics.includes(x))
  const near = unmatched.map((x) => ({ x, to: metrics.find((m) => m.toLowerCase() === x.toLowerCase() || (Math.min(m.length, x.length) >= 6 && lev(m, x) <= 2)) })).filter((p) => p.to)
  if (near.length) return f('metric-names', 'fail', 'Metric event names', { ...base, what: `trackEvent sent ${near.map((p) => `"${p.x}"`).join(', ')}, which looks like a misspelt metric event.`, evidence: [...near.map((p) => `"${p.x}" looks like "${p.to}"`), `metrics expect: ${metrics.join(', ')}`], repro: 'Compare the event names in the Network tab with the metrics list.', fix: 'Rename the `trackEvent` argument to the metric\'s event name, or change the metric\'s event name in Flagsmith.' })
  if (unmatched.length) return f('metric-names', 'warn', 'Metric event names', { ...base, what: `trackEvent sent ${unmatched.map((x) => `"${x}"`).join(', ')}, which no metric listens for. Fine for analytics events; a problem if it was meant to count.`, evidence: [`metrics expect: ${metrics.join(', ')}`], repro: 'Compare the event names in the Network tab with the metrics list.', fix: 'If the event should drive a metric, rename it to the metric\'s event name or create a metric for it.' })
  if (!sent.length) return f('metric-names', 'unknown', 'Metric event names', { ...base, what: 'No trackEvent call observed yet.', evidence: [`metrics expect: ${metrics.join(', ')}`], repro: 'Complete the conversion in the app, then re-check.', fix: 'None until a conversion event is tracked.' })
  const never = metrics.filter((m) => !sent.includes(m))
  return f('metric-names', 'pass', 'Metric event names', { ...base, what: 'Every tracked event name matches a metric event name in this environment.', evidence: [...sent.map((x) => `"${x}" matches a metric`), ...(never.length ? [`not tracked in this session: ${never.join(', ')}`] : [])], repro: 'Compare the Network tab with the metrics list.', fix: 'None needed.' })
}

export function checkBuffer(s: Snapshot): Finding {
  const flush = s.flushIntervalMs && s.flushIntervalMs > 0 ? s.flushIntervalMs : DEFAULT_FLUSH_MS
  const base = { why: `The SDK buffers events and sends them every ${Math.round(flush / 1000)} s${s.flushIntervalMs ? '' : ' by default'}. If the page closes first, buffered events are lost.`, where: '`flagsmith.flushEvents()` / `eventProcessorConfig.flushInterval`' }
  const tracked = s.calls.filter((c) => ok(c) && (c.api === 'trackEvent' || c.api === 'trackExposureEvent' || c.api === 'getExperimentFlag'))
  const delivered = eventsOf(s).filter(accepted)
  if (!tracked.length) return f('buffer', 'unknown', 'Event buffer', { ...base, what: 'No events have been tracked yet.', evidence: [], repro: 'Track an event and re-check.', fix: 'None.' })
  const last = Math.max(...tracked.map((c) => c.at))
  const lastOk = Math.max(0, ...delivered.map((e) => e.at))
  if (lastOk >= last) return f('buffer', 'pass', 'Event buffer', { ...base, what: 'The most recent tracked event was followed by a successful send.', evidence: [`last track ${s.now - last} ms ago, last delivery after it`], repro: 'Network tab.', fix: 'None needed.' })
  if (s.now - last > flush * 1.5) return f('buffer', 'warn', 'Event buffer', { ...base, what: `The last tracked event is ${Math.round((s.now - last) / 1000)} s old and no successful send followed it.`, evidence: [`${plural(tracked.reduce((a, c) => a + n(c), 0), 'tracked call')}; accepted deliveries: ${delivered.length}`], repro: 'Track an event; wait past the flush interval; look for a v1/events request.', fix: 'Call `await flagsmith.flushEvents()` before navigation/unload, or lower `flushInterval`.' })
  return f('buffer', 'unknown', 'Event buffer', { ...base, what: 'Events are still inside the flush interval.', evidence: [], repro: 'Wait for the flush or call flushEvents().', fix: 'None yet.' })
}

export function checkWarehouse(s: Snapshot): Finding {
  const base = { why: 'The events endpoint answering 2xx does not prove the warehouse stored the data. Only the admin API can show that, and Flagscope compares event NAMES and recency, not individual events.', where: 'Flagsmith -> Environment settings -> Warehouse' }
  const sv = s.server
  if (!sv || sv.warehouseConnected === undefined) return f('warehouse', 'unknown', 'Warehouse persistence', { ...base, what: 'Not observable from the browser.', evidence: [], repro: 'Open Flagsmith -> Environment settings -> Warehouse -> Events, or give Flagscope `serverEvidence` (see the README).', fix: 'Not applicable.' })
  if (sv.warehouseConnected === false) return f('warehouse', 'fail', 'Warehouse persistence', { ...base, what: 'No connected warehouse for this environment.', evidence: ['warehouse connection status != connected'], repro: 'Environment settings -> Warehouse.', fix: 'Enable the Flagsmith database warehouse (needs `EXPERIMENTATION_ENABLED=true`).' })
  const acc = eventsOf(s).filter(accepted)
  const sent = [...new Set(acc.flatMap((e) => (e.events ?? []).map((x) => x.event)).filter(Boolean))]
  if (!acc.length || !sent.length) return f('warehouse', 'unknown', 'Warehouse persistence', { ...base, what: 'No accepted events request with readable event names in this session, so there is nothing to look for in the warehouse.', evidence: [`warehouse connected; stored names: ${sv.storedEventNames.join(', ') || '(none)'} (may be from earlier sessions; not evidence about this one)`], repro: 'Get a 2xx from the events endpoint first.', fix: 'Fix delivery, then re-check.' })
  const missing = sent.filter((x) => !sv.storedEventNames.includes(x))
  if (missing.length) return f('warehouse', 'fail', 'Warehouse persistence', { ...base, what: `The endpoint accepted these events, but they are not in the warehouse: ${missing.join(', ')}.`, evidence: [`stored: ${sv.storedEventNames.join(', ') || '(none)'}`], repro: 'GET warehouse-connections/<id>/events/.', fix: 'Check the events URL and ingestion health.' })
  const first = Math.min(...acc.map((e) => e.at))
  if (sv.lastEventAt === undefined) return f('warehouse', 'unknown', 'Warehouse persistence', { ...base, what: 'The accepted event names exist in the warehouse, but no recency evidence was supplied, so they may come from earlier sessions.', evidence: [`stored: ${sv.storedEventNames.join(', ')}`], repro: 'Include the warehouse connection\'s `last_event_received_at` as `lastEventAt`.', fix: 'Supply `lastEventAt` in `serverEvidence`.' })
  // Flagsmith's last-event statistic can lag by up to a minute when events arrive in bursts, so "older than this session" is not evidence of loss: it is "not provable yet".
  if (sv.lastEventAt < first - 5_000) return f('warehouse', 'unknown', 'Warehouse persistence', { ...base, what: 'The accepted event names exist in the warehouse, but its last-event statistic has not caught up with this session yet, so persistence is not provable right now.', evidence: [`newest stored event is ${Math.round((first - sv.lastEventAt) / 1000)} s older than the first accepted request`, 'the statistic can lag by up to a minute after bursts of events'], repro: 'Press Recheck again in a few seconds.', fix: 'If it never catches up, check the Flagsmith API and ingestion logs.' })
  return f('warehouse', 'pass', 'Warehouse persistence', { ...base, what: 'Accepted event names are present in the warehouse and something was stored after this session began.', evidence: [`stored: ${sv.storedEventNames.join(', ')}`, 'name-level match: same-named events from earlier sessions would also match'], repro: 'GET warehouse-connections/<id>/events/.', fix: 'None needed.' })
}

/** Pipeline order: the first failing check is where the signal stops. */
export const CHECKS = [checkEventsEnabled, checkIdentity, checkExposure, checkVariantName, checkEventsEndpoint, checkEventsDelivery, checkWarehouse, checkMetricNames, checkBuffer]

const ORDER: Record<Status, number> = { fail: 0, warn: 1, unknown: 2, pass: 3 }
const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d)
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)
const strs = (v: unknown): string[] | undefined => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined)
const rec = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v)

/** Coerce anything into a well-formed Snapshot. Host-supplied input (metricEvents, serverEvidence, wrapped SDK data) is
 *  untrusted: bad shapes must degrade a check to "not observable", never crash the UI or print "undefined". */
export function normalize(raw: unknown): Snapshot {
  const s: Record<string, any> = rec(raw) ? raw : {}
  const list = (v: unknown) => (Array.isArray(v) ? v.filter(rec) : [])
  const sv = rec(s.server) ? s.server : undefined
  return {
    now: num(s.now, Date.now()), sdkVersion: str(s.sdkVersion), apiUrl: str(s.apiUrl), eventsEnabled: s.eventsEnabled === true, identity: str(s.identity) || null,
    flags: list(s.flags).filter((x) => typeof x.name === 'string').map((x) => ({ name: x.name, enabled: x.enabled === true, value: x.value, variant: typeof x.variant === 'string' ? x.variant : null, experiment: rec(x.experiment) ? { id: num(x.experiment.id, 0), name: str(x.experiment.name) || 'unnamed experiment', inExperiment: x.experiment.inExperiment === true } : undefined })),
    http: list(s.http).map((h) => ({ id: num(h.id, 0), at: num(h.at, 0), kind: h.kind === 'events' || h.kind === 'flags' ? h.kind : 'other', method: str(h.method) || 'GET', url: str(h.url) || '', status: typeof h.status === 'number' && Number.isFinite(h.status) ? h.status : undefined, error: str(h.error), errorName: str(h.errorName), ms: typeof h.ms === 'number' ? h.ms : undefined, events: Array.isArray(h.events) ? h.events.filter(rec).map((e) => ({ event: str(e.event) ?? '', feature_name: str(e.feature_name) ?? null, identifier: str(e.identifier) ?? null, value: str(e.value) ?? null })) : undefined })),
    calls: list(s.calls).filter((c) => typeof c.api === 'string').map((c) => ({ at: num(c.at, 0), firstAt: num(c.firstAt, num(c.at, 0)), count: Math.max(1, Math.floor(num(c.count, 1))), api: c.api, name: str(c.name), identity: str(c.identity) || null, error: str(c.error) })),
    logs: strs(s.logs) ?? [], dropped: rec(s.dropped) ? { http: num(s.dropped.http, 0), calls: num(s.dropped.calls, 0) } : undefined, flushIntervalMs: typeof s.flushIntervalMs === 'number' && s.flushIntervalMs > 0 ? s.flushIntervalMs : undefined, metricEvents: strs(s.metricEvents),
    server: sv ? { warehouseConnected: typeof sv.warehouseConnected === 'boolean' ? sv.warehouseConnected : undefined, storedEventNames: strs(sv.storedEventNames) ?? [], metricEvents: strs(sv.metricEvents) ?? [], lastEventAt: typeof sv.lastEventAt === 'number' && Number.isFinite(sv.lastEventAt) ? sv.lastEventAt : undefined } : undefined,
  }
}

/** A check that throws must not take the others (or the UI) down, and must never read as healthy. */
function safely(check: (s: Snapshot) => Finding, s: Snapshot): Finding {
  try { return check(s) } catch (e: any) {
    const id = check.name.replace(/^check/, '').replace(/([A-Z])/g, (_m, c, i) => (i ? '-' : '') + c.toLowerCase())
    return { id, status: 'unknown', title: id.replace(/-/g, ' '), what: 'This check could not run on the data it was given.', why: 'Flagscope refuses to guess when its input is malformed.', where: 'Flagscope', evidence: [], repro: 'Re-run after reloading the page; if it persists, file an issue with the snapshot.', fix: `Internal error: ${String(e?.message ?? e).slice(0, 120)}` }
  }
}

export function diagnose(input: Snapshot): Finding[] {
  const s = normalize(input)
  return CHECKS.map((c) => safely(c, s)).sort((a, b) => ORDER[a.status] - ORDER[b.status])
}
export function summarise(findings: Finding[]) {
  const c = (st: Status) => findings.filter((x) => x.status === st).length
  return { fail: c('fail'), warn: c('warn'), pass: c('pass'), unknown: c('unknown') }
}
