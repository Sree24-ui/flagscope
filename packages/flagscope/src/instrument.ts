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
  /** Flags API base URL passed to `flagsmith.init({ api })`. */
  apiUrl?: string
  sdkVersion?: string
  metricEvents?: string[]
  /** Max records kept per list. */
  limit?: number
  /** Also read SDK log lines from console.log (they start with "FLAGSMITH:"). Brittle by nature; off by default. */
  tapConsole?: boolean
  fetch?: LikeFetch
  now?: () => number
}


const REGISTRY = new WeakMap<object, unknown>()

/** One observer per SDK instance: calling this again on the same instance returns the existing observer (so a second
 *  mount can never be a blind, empty copy) and applies any new options to it. */
export function instrument(flagsmith: FlagsmithLike, initial: InstrumentOptions = {}): Instrument {
  const existing = REGISTRY.get(flagsmith) as Instrument | undefined
  if (existing) { existing.configure(initial); return existing }
  const inst = create(flagsmith, initial)
  REGISTRY.set(flagsmith, inst)
  return inst
}

function create(flagsmith: FlagsmithLike, initial: InstrumentOptions) {
  const opts: InstrumentOptions = { ...initial }
  const limit = opts.limit ?? 500
  const now = opts.now ?? (() => Date.now())
  const http: HttpRecord[] = []
  const calls: CallRecord[] = []
  const logs: string[] = []
  const listeners = new Set<() => void>()
  let seq = 0
  const emit = () => listeners.forEach((l) => l())
  const push = <T>(arr: T[], item: T) => { arr.push(item); if (arr.length > limit) arr.shift(); emit() }

  const identityOf = (): string | null => {
    try {
      const fromCtx = flagsmith.getContext?.()?.identity?.identifier
      if (fromCtx) return fromCtx
    } catch { /* ignore */ }
    const id = flagsmith.identity
    if (typeof id === 'string') return id
    return (id && typeof id === 'object' && id.identifier) || null
  }

  const classify = (url: string): HttpRecord['kind'] => {
    if (/\/v1\/events\/?(\?|$)/.test(url)) return 'events'
    if (/\/(identities|flags|environment-document)\/?(\?|$)/.test(url)) return 'flags'
    return 'other'
  }

  const baseFetch: LikeFetch = opts.fetch ?? ((...a) => (globalThis.fetch as LikeFetch)(...a))

  /** Pass this as `fetch` in `flagsmith.init({ fetch })` so Flagscope can see real HTTP outcomes. */
  const wrappedFetch: LikeFetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input?.url ?? String(input)
    const rec: HttpRecord = { id: ++seq, at: now(), kind: classify(url), method: (init?.method ?? 'GET').toUpperCase(), url: url.replace(/([?&](identifier|key)=)[^&]*/gi, '$1…') }
    if (rec.kind === 'events' && typeof init?.body === 'string') {
      try { rec.events = (JSON.parse(init.body).events ?? []).map((e: any) => ({ event: e.event, feature_name: e.feature_name ?? null, identifier: e.identifier ?? null, value: e.value ?? null })) } catch { /* body not JSON */ }
    }
    const t0 = now()
    try {
      const res = await baseFetch(input, init)
      rec.status = res?.status
      rec.ms = now() - t0
      return res
    } catch (e: any) {
      rec.error = String(e?.message ?? e)
      rec.ms = now() - t0
      throw e
    } finally {
      push(http, rec)
    }
  }

  const wrap = (api: SdkApi) => {
    const orig = (flagsmith as any)[api]
    if (typeof orig !== 'function' || orig.__flagscope) return
    const fn = function (this: unknown, ...args: any[]) {
      const rec: CallRecord = { at: now(), api, name: typeof args[0] === 'string' ? args[0] : undefined, identity: identityOf() }
      try {
        const out = orig.apply(this ?? flagsmith, args)
        push(calls, rec)
        return out
      } catch (e: any) {
        rec.error = String(e?.message ?? e)
        push(calls, rec)
        throw e
      }
    }
    ;(fn as any).__flagscope = true
    ;(flagsmith as any)[api] = fn
  }
  ;(['getValue', 'hasFeature', 'getExperimentFlag', 'trackEvent', 'trackExposureEvent', 'flushEvents'] as SdkApi[]).forEach(wrap)

  let restoreConsole: (() => void) | undefined
  if (opts.tapConsole && typeof console !== 'undefined') {
    const orig = console.log
    console.log = (...a: unknown[]) => {
      if (typeof a[0] === 'string' && a[0].startsWith('FLAGSMITH:')) push(logs, a.filter((x) => typeof x === 'string').join(' ').replace(/^FLAGSMITH:\s*\d+ ms /, ''))
      orig.apply(console, a as any)
    }
    restoreConsole = () => { console.log = orig }
  }

  const readFlags = (): FlagView[] => {
    let all: Record<string, any> = {}
    try { all = flagsmith.getAllFlags?.() ?? {} } catch { return [] }
    if (!all || typeof all !== 'object') return []
    return Object.entries(all).filter(([, f]) => f && typeof f === 'object').map(([name, f]: [string, any]) => ({ name, enabled: !!f.enabled, value: f.value, variant: f.variant ?? null, experiment: f.experiment ? { id: f.experiment.id, name: f.experiment.name, inExperiment: !!f.experiment.inExperiment } : undefined }))
  }

  return {
    fetch: wrappedFetch,
    snapshot(): Snapshot {
      return { now: now(), sdkVersion: opts.sdkVersion, apiUrl: opts.apiUrl, eventsEnabled: !!flagsmith.eventsEnabled, identity: identityOf(), flags: readFlags(), http: [...http], calls: [...calls], logs: [...logs], metricEvents: opts.metricEvents }
    },
    /** Forget everything observed so far, so a re-check only reflects behaviour after a fix. */
    /** Update options that are only known after your own config loads (apiUrl, metricEvents, sdkVersion). */
    configure(next: Pick<InstrumentOptions, 'apiUrl' | 'metricEvents' | 'sdkVersion'>) { Object.assign(opts, next); emit() },
    reset() { http.length = 0; calls.length = 0; logs.length = 0; emit() },
    subscribe(fn: () => void) { listeners.add(fn); return () => listeners.delete(fn) },
    dispose() { restoreConsole?.(); listeners.clear() },
  }
}
export type Instrument = ReturnType<typeof create>
