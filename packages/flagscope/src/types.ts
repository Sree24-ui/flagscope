/** One HTTP call the SDK made, as seen by the Flagscope fetch wrapper. Stores origin + path only (never the query string,
 *  fragment, userinfo, headers or credentials). */
export interface HttpRecord {
  id: number
  at: number
  kind: 'flags' | 'events' | 'other'
  method: string
  url: string
  status?: number
  error?: string
  /** `error.name`, e.g. "AbortError" when the SDK's own 3 s events timeout fired. */
  errorName?: string
  ms?: number
  /** Parsed from the request body of an events call: names and identifiers only. `value` is kept only for `$flag_exposure`
   *  (it is the variant name there); for every other event it is not stored. */
  events?: { event: string; feature_name: string | null; identifier: string | null; value: string | null }[]
}

export type SdkApi = 'getValue' | 'hasFeature' | 'getExperimentFlag' | 'trackEvent' | 'trackExposureEvent' | 'flushEvents'

/** Calls into the Flagsmith SDK's public API, aggregated by (api, name, identity, error): `count` calls between `firstAt`
 *  and `at` (the latest). Aggregation keeps rarely-made calls (one exposure read) from being evicted by chatty ones. */
export interface CallRecord {
  at: number
  firstAt?: number
  count?: number
  api: SdkApi
  name?: string
  identity?: string | null
  error?: string
}

export interface FlagView {
  name: string
  enabled: boolean
  value: unknown
  variant?: string | null
  experiment?: { id: number; name: string; inExperiment: boolean }
}

export interface ServerEvidence {
  /** From the Flagsmith admin API (needs an admin token; never available in the browser). `undefined` = unknown. */
  warehouseConnected?: boolean
  storedEventNames: string[]
  metricEvents: string[]
  /** Epoch ms of the newest stored event (warehouse connection `last_event_received_at`). */
  lastEventAt?: number
  exposureBuckets?: Record<string, number>
}

export interface Snapshot {
  now: number
  sdkVersion?: string
  /** Flags API base URL the SDK was initialised with (inferred from the first flags request when not supplied). */
  apiUrl?: string
  eventsEnabled: boolean
  identity: string | null
  flags: FlagView[]
  http: HttpRecord[]
  calls: CallRecord[]
  logs: string[]
  /** How many observations were evicted by the size limits. Absence-based verdicts must not be trusted when > 0. */
  dropped?: { http: number; calls: number }
  /** The SDK's events flush interval in ms (default 10 000). */
  flushIntervalMs?: number
  /** Event names your experiment metrics expect. Supply them (or `server`) to enable the metric-name check. */
  metricEvents?: string[]
  server?: ServerEvidence
}

export type Status = 'fail' | 'warn' | 'pass' | 'unknown'

export interface Finding {
  id: string
  status: Status
  title: string
  /** One-sentence verdict. */
  what: string
  why: string
  where: string
  /** Observations this verdict is based on. A `pass` always has some; `unknown` usually has none. */
  evidence: string[]
  repro: string
  fix: string
}
