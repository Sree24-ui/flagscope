import type { CallRecord, FlagView, HttpRecord, SdkApi, Snapshot } from './types'

type LikeFetch = (input: any, init?: any) => Promise<any>
/** The slice of the Flagsmith SDK instance that Flagscope touches. Typed loosely on purpose: these APIs are @experimental in the SDK. */
export interface FlagsmithLike {
  getAllFlags?: () => Record<string, any>
  getValue?: (...a: any[]) => any
  hasFeature?: (...a: any[]) => any
  getExperimentFlag?: (...a: any[]) => any
  trackEvent?: (...a: any[]) => any
  trackExposureEvent?: (...a: any[]) => any
  flushEvents?: (...a: any[]) => Promise<void>
  eventsEnabled?: boolean
  identity?: { identifier?: string } | string | null
  getContext?: () => { identity?: { identifier?: string | null } | null; environment?: unknown } | undefined
}

export interface InstrumentOptions {
  /** Flags API base URL passed to `flagsmith.init({ api })`. Inferred from the first flags request when omitted. */
  apiUrl?: string
  sdkVersion?: string
  metricEvents?: string[]
  /** `eventProcessorConfig.flushInterval` you pass to the SDK (ms). Default 10 000. */
  flushIntervalMs?: number
  /** Max records kept per list (events requests, other requests, distinct SDK calls). Default 300. */
  limit?: number
  /** Also read SDK log lines from console.log (they start with "FLAGSMITH:"). Brittle by nature; off by default. */
  tapConsole?: boolean
  fetch?: LikeFetch
  now?: () => number
}

const REGISTRY = new WeakMap<object, Instrument>()
const API_BASE = /^(.*\/api\/v1\/)/
const scrub = (s: unknown) => String(s ?? '').replace(/(Token|Api-Key|Bearer)\s+[A-Za-z0-9._-]{8,}/gi, '$1 [redacted]').replace(/\b(key|token|secret|password)(["']?\s*[:=]\s*["']?)[A-Za-z0-9._-]{8,}/gi, '$1$2[redacted]').slice(0, 160)
/** origin + path only: no query, fragment or userinfo (identifiers and keys can live there). */
const safeUrl = (u: string) => { try { const x = new URL(u); return x.origin + x.pathname } catch { return scrub(u.split(/[?#]/)[0]).replace(/\/\/[^/]*@/, '//') } }

/** One observer per SDK instance: calling this again on the same instance returns the existing observer (so a second
 *  mount can never be a blind, empty copy) and applies any new options to it. */
export function instrument(flagsmith: FlagsmithLike, initial: InstrumentOptions = {}): Instrument {
  const existing = REGISTRY.get(flagsmith)
  if (existing) { existing.configure(initial); return existing }
  const inst = create(flagsmith, initial, () => REGISTRY.delete(flagsmith))
  REGISTRY.set(flagsmith, inst)
  return inst
}

function create(flagsmith: FlagsmithLike, initial: InstrumentOptions, onDispose: () => void) {
  const opts: InstrumentOptions = { ...initial }
  const limit = () => opts.limit ?? 300
  const now = () => (opts.now ?? Date.now)()
  const events: HttpRecord[] = [], other: HttpRecord[] = [], calls: CallRecord[] = []
  const callIndex = new Map<string, CallRecord>()
  const dropped = { http: 0, calls: 0 }
  const logs: string[] = []
  const listeners = new Set<() => void>()
  let seq = 0, epoch = 0
  // A throwing subscriber must never break the wrapped SDK call or fetch.
  const emit = () => listeners.forEach((l) => { try { l() } catch { /* ignore */ } })
  const bound = <T>(arr: T[], item: T, counter: 'http' | 'calls') => { arr.push(item); if (arr.length > limit()) { arr.shift(); dropped[counter]++ } }

  const identityOf = (): string | null => {
    try { const fromCtx = flagsmith.getContext?.()?.identity?.identifier; if (fromCtx) return fromCtx } catch { /* ignore */ }
    const id = flagsmith.identity
    if (typeof id === 'string') return id || null
    return (id && typeof id === 'object' && id.identifier) || null
  }
  const classify = (url: string): HttpRecord['kind'] => /\/v1\/events\/?(\?|$)/.test(url) ? 'events' : /\/(identities|flags|environment-document)\/?(\?|$)/.test(url) ? 'flags' : 'other'
  const baseFetch: LikeFetch = opts.fetch ?? ((...a) => (globalThis.fetch as LikeFetch)(...a))

  /** Pass this as `fetch` in `flagsmith.init({ fetch })` so Flagscope can observe real HTTP outcomes. */
  const wrappedFetch: LikeFetch = async (input, init) => {
    const isReq = typeof input === 'object' && input !== null && typeof (input as any).url === 'string' && typeof (input as any).method === 'string'
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : isReq ? (input as any).url : String((input as any)?.url ?? input)
    const rec: HttpRecord = { id: ++seq, at: now(), kind: classify(rawUrl), method: String(init?.method ?? (isReq ? (input as any).method : 'GET')).toUpperCase(), url: safeUrl(rawUrl) }
    const myEpoch = epoch
    if (rec.kind === 'events') {
      let body: unknown = init?.body
      if (typeof body !== 'string' && isReq) { try { body = await (input as any).clone().text() } catch { body = undefined } }
      if (typeof body === 'string') {
        try { rec.events = (JSON.parse(body).events ?? []).filter((e: any) => e && typeof e === 'object').map((e: any) => ({ event: String(e.event ?? ''), feature_name: e.feature_name ?? null, identifier: e.identifier ?? null, value: e.event === '$flag_exposure' ? (e.value ?? null) : null })) } catch { /* body not JSON */ }
      }
    }
    const t0 = now()
    try {
      const res = await baseFetch(input, init)
      rec.status = res?.status; rec.ms = now() - t0
      return res
    } catch (e: any) {
      rec.error = scrub(e?.message ?? e); rec.errorName = typeof e?.name === 'string' ? e.name : undefined; rec.ms = now() - t0
      throw e
    } finally {
      if (myEpoch === epoch) { bound(rec.kind === 'events' ? events : other, rec, 'http'); emit() } // a request that began before reset() is not evidence about "now"
    }
  }

  const record = (api: SdkApi, name: string | undefined, error?: string) => {
    const identity = identityOf(), t = now(), key = `${api}|${name ?? ''}|${identity ?? ''}|${error ?? ''}`
    const hit = callIndex.get(key)
    if (hit) { hit.count = (hit.count ?? 1) + 1; hit.at = t }
    else { const r: CallRecord = { api, name, identity, error, at: t, firstAt: t, count: 1 }; callIndex.set(key, r); bound(calls, r, 'calls'); if (calls.length === limit() && callIndex.size > limit() + 50) for (const [k, v] of callIndex) if (!calls.includes(v)) callIndex.delete(k) }
    emit()
  }

  const originals = new Map<SdkApi, any>()
  const wrap = (api: SdkApi) => {
    let orig = (flagsmith as any)[api]
    if (typeof orig !== 'function') return
    if (orig.__flagscope) orig = orig.__orig // wrapped by an earlier (disposed) observer: wrap the real method, not the wrapper
    const fn = function (this: unknown, ...args: any[]) {
      const name = typeof args[0] === 'string' ? args[0] : undefined
      try {
        const out = orig.apply(this ?? flagsmith, args)
        if (out && typeof out.then === 'function') { record(api, name); out.then?.(undefined, (e: any) => record(api, name, scrub(e?.message ?? e))); return out }
        record(api, name); return out
      } catch (e: any) { record(api, name, scrub(e?.message ?? e)); throw e }
    }
    ;(fn as any).__flagscope = true; (fn as any).__orig = orig
    originals.set(api, fn)
    ;(flagsmith as any)[api] = fn
  }
  ;(['getValue', 'hasFeature', 'getExperimentFlag', 'trackEvent', 'trackExposureEvent', 'flushEvents'] as SdkApi[]).forEach(wrap)

  let restoreConsole: (() => void) | undefined
  if (opts.tapConsole && typeof console !== 'undefined') {
    const orig = console.log
    console.log = (...a: unknown[]) => {
      if (typeof a[0] === 'string' && a[0].startsWith('FLAGSMITH:')) { logs.push(scrub(a.filter((x) => typeof x === 'string').join(' ').replace(/^FLAGSMITH:\s*\d+ ms /, ''))); if (logs.length > 200) logs.shift(); emit() }
      orig.apply(console, a as any)
    }
    restoreConsole = () => { console.log = orig }
  }

  const readFlags = (): FlagView[] => {
    let all: unknown = {}
    try { all = flagsmith.getAllFlags?.() ?? {} } catch { return [] }
    if (!all || typeof all !== 'object' || Array.isArray(all)) return []
    return Object.entries(all as Record<string, any>).filter(([, f]) => f && typeof f === 'object').map(([name, f]) => ({ name, enabled: !!f.enabled, value: f.value, variant: f.variant ?? null, experiment: f.experiment ? { id: f.experiment.id, name: f.experiment.name, inExperiment: !!f.experiment.inExperiment } : undefined }))
  }
  /** Flags API base: supplied, or inferred from the first observed flags request (…/api/v1/). */
  const inferApiUrl = () => { if (opts.apiUrl) return opts.apiUrl; const r = other.find((x) => x.kind === 'flags') ?? undefined; return r ? API_BASE.exec(r.url)?.[1] : undefined }

  return {
    fetch: wrappedFetch,
    snapshot(): Snapshot {
      return { now: now(), sdkVersion: opts.sdkVersion, apiUrl: inferApiUrl(), eventsEnabled: !!flagsmith.eventsEnabled, identity: identityOf(), flags: readFlags(), http: [...events, ...other].sort((a, b) => a.id - b.id), calls: calls.map((c) => ({ ...c })), logs: [...logs], dropped: { ...dropped }, flushIntervalMs: opts.flushIntervalMs, metricEvents: opts.metricEvents }
    },
    /** Update options that are only known after your own config loads. `undefined` values are ignored. */
    configure(next: Pick<InstrumentOptions, 'apiUrl' | 'metricEvents' | 'sdkVersion' | 'flushIntervalMs'>) {
      for (const [k, v] of Object.entries(next)) if (v !== undefined) (opts as any)[k] = v
      emit()
    },
    /** Forget everything observed so far, so a re-check only reflects behaviour after a fix. Requests already in flight are
     *  ignored when they finish. (One-shot evidence such as a single getExperimentFlag call must be produced again.) */
    reset() { epoch++; events.length = 0; other.length = 0; calls.length = 0; callIndex.clear(); logs.length = 0; dropped.http = 0; dropped.calls = 0; emit() },
    subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn) } },
    /** Restore the SDK's original methods and the console, and forget this observer. */
    dispose() {
      for (const [api, fn] of originals) if ((flagsmith as any)[api] === fn) (flagsmith as any)[api] = (fn as any).__orig
      originals.clear(); restoreConsole?.(); listeners.clear(); onDispose()
    },
  }
}
export type Instrument = ReturnType<typeof create>
