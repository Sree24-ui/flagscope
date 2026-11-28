import { describe, expect, it } from 'vitest'
import { diagnose } from '../src'

// Deterministic PRNG so failures are reproducible.
const rng = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)
const WEIRD: unknown[] = [null, undefined, '', 'x', 0, -1, NaN, Infinity, true, false, [], {}, [null], { a: 1 }, '<img src=x onerror=alert(1)>', 'a'.repeat(5000), Symbol.iterator.toString(), 1e21]
const pick = <T>(r: () => number, xs: readonly T[]) => xs[Math.floor(r() * xs.length)]!
const maybe = (r: () => number, v: unknown) => (r() < 0.25 ? pick(r, WEIRD) : v)

function snapshot(r: () => number): any {
  const flag = () => ({ name: maybe(r, 'checkout_flow'), enabled: maybe(r, r() < 0.5), value: maybe(r, 'one_click'), variant: maybe(r, r() < 0.5 ? null : 'control'), experiment: r() < 0.7 ? maybe(r, { id: 1, name: maybe(r, 'exp'), inExperiment: maybe(r, r() < 0.5) }) : undefined })
  const http = () => ({ id: 1, at: maybe(r, 1000), kind: pick(r, ['events', 'flags', 'other', 'bogus'] as const), method: maybe(r, 'POST'), url: maybe(r, pick(r, ['http://127.0.0.1:8000/api/v1/events', 'https://events.api.flagsmith.com/v1/events', 'not a url', ''])), status: maybe(r, pick(r, [200, 202, 400, 401, 403, 404, 405, 429, 500, 503, undefined])), error: maybe(r, undefined), events: maybe(r, [{ event: maybe(r, '$flag_exposure'), feature_name: maybe(r, 'checkout_flow'), identifier: maybe(r, 'u'), value: maybe(r, null) }]) })
  const call = () => ({ at: maybe(r, 1000), api: pick(r, ['getValue', 'hasFeature', 'getExperimentFlag', 'trackEvent', 'trackExposureEvent', 'flushEvents'] as const), name: maybe(r, 'checkout_flow'), identity: maybe(r, 'u') })
  const n = () => Math.floor(r() * 4)
  return {
    now: maybe(r, 100_000), sdkVersion: maybe(r, '12.6.0'), apiUrl: maybe(r, pick(r, ['http://127.0.0.1:8000/api/v1/', 'https://edge.api.flagsmith.com/api/v1/', 'garbage', ''])),
    eventsEnabled: maybe(r, r() < 0.5), identity: maybe(r, 'u'),
    flags: Array.from({ length: n() }, flag), http: Array.from({ length: n() }, http), calls: Array.from({ length: n() }, call), logs: [],
    metricEvents: r() < 0.5 ? maybe(r, ['purchase_completed']) : undefined,
    server: r() < 0.4 ? maybe(r, { warehouseConnected: maybe(r, true), storedEventNames: maybe(r, ['a']), metricEvents: maybe(r, ['m']), lastEventAt: maybe(r, 5) }) : undefined,
  }
}

describe('Doctor robustness (fuzz, 3000 seeded snapshots)', () => {
  it('never throws, always returns the 9 checks with valid statuses, and never passes without evidence', () => {
    const r = rng(12345)
    const bad: string[] = []
    for (let i = 0; i < 3000; i++) {
      const s = snapshot(r)
      let out: any[]
      try { out = diagnose(s) } catch (e: any) { bad.push(`#${i} threw: ${e?.message}`); continue }
      if (out.length !== 9) bad.push(`#${i} ${out.length} findings`)
      for (const f of out) {
        if (!['fail', 'warn', 'pass', 'unknown'].includes(f.status)) bad.push(`#${i} ${f.id} bad status ${f.status}`)
        if (f.status === 'pass' && (!Array.isArray(f.evidence) || f.evidence.length === 0)) bad.push(`#${i} ${f.id} pass without evidence`)
        for (const k of ['title', 'what', 'why', 'where', 'repro', 'fix']) if (typeof f[k] !== 'string') bad.push(`#${i} ${f.id}.${k} not a string`)
        if (/undefined|\[object Object\]|NaN/.test(f.what + f.evidence.join(' '))) bad.push(`#${i} ${f.id} leaks "${(f.what + f.evidence.join(' ')).match(/undefined|\[object Object\]|NaN/)![0]}"`)
      }
    }
    expect(bad.slice(0, 15)).toEqual([])
  })
})
