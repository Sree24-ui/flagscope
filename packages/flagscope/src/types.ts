/** One HTTP call the SDK made, as seen by the Flagscope fetch wrapper. Never contains credentials. */
export interface HttpRecord {
  id: number
  at: number
  kind: 'flags' | 'events' | 'other'
  method: string
  url: string
  status?: number
  error?: string
  ms?: number
  /** Parsed from the request body of an events call. */
  events?: { event: string; feature_name: string | null; identifier: string | null; value: string | null }[]
}

export type SdkApi = 'getValue' | 'hasFeature' | 'getExperimentFlag' | 'trackEvent' | 'trackExposureEvent' | 'flushEvents'

/** One call into the Flagsmith SDK's public API, as seen by the Flagscope method wrappers. */
export interface CallRecord {
  at: number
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
  /** From the Flagsmith admin API (needs an admin token; never available in the browser). */
  warehouseConnected: boolean
  storedEventNames: string[]
  metricEvents: string[]
  /** Epoch ms of the newest stored event (warehouse connection `last_event_received_at`). */
  lastEventAt?: number
  exposureBuckets?: Record<string, number>
}

export interface Snapshot {
  now: number
  sdkVersion?: string
  /** Flags API base URL the SDK was initialised with. */
  apiUrl?: string
  eventsEnabled: boolean
  identity: string | null
  flags: FlagView[]
  http: HttpRecord[]
  calls: CallRecord[]
  logs: string[]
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
  /** Observations this verdict is based on. Empty when status is `unknown`. */
  evidence: string[]
  repro: string
  fix: string
}
