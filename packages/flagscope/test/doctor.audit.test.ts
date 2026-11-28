// Regression tests for defects found by the independent QA audit (each named after the scenario).
import { describe, expect, it } from 'vitest'
import { diagnose, checkEventsEndpoint, checkEventsDelivery, checkExposure, checkIdentity, checkMetricNames, checkBuffer, checkWarehouse } from '../src'
import type { Snapshot } from '../src'

const base = (o: Partial<Snapshot> = {}): Snapshot => ({ now: 100_000, eventsEnabled: true, identity: 'u1', flags: [], http: [], calls: [], logs: [], ...o })
const ev = (url: string, status: number | undefined, at = 1000, events: any[] = [], extra: any = {}) => ({ id: at, at, kind: 'events' as const, method: 'POST', url, status, events, ...extra })
const exp = { name: 'checkout_flow', enabled: true, value: 'a', variant: 'control', experiment: { id: 1, name: 'e', inExperiment: true } }
const call = (api: any, name: string, o: any = {}) => ({ at: 500, api, name, identity: 'u1', count: 1, ...o })
const exposure = (id = 'u1', name = 'checkout_flow') => [{ event: '$flag_exposure', feature_name: name, identifier: id, value: 'control' }]

describe('events endpoint', () => {
  it('unknown API URL: never "pass" (headline Cloud-default bug must not be hidden)', () => {
    const f = checkEventsEndpoint(base({ http: [ev('https://events.api.flagsmith.com/v1/events', 202)] }))
    expect(f.status).toBe('unknown'); expect(f.what).toMatch(/does not know your flags API URL/)
  })
  it('apiUrl without trailing slash does not cause a false fail', () => {
    expect(checkEventsEndpoint(base({ apiUrl: 'http://h:8000/api/v1', http: [ev('http://h:8000/api/v1/events', 202)] })).status).toBe('pass')
  })
  it('a Cloud events host with a self-hosted API fails even when the API host has a port', () => {
    expect(checkEventsEndpoint(base({ apiUrl: 'https://flags.corp.dev:8443/api/v1/', http: [ev('https://events.api.flagsmith.com/v1/events', 401)] })).status).toBe('fail')
  })
})

describe('event delivery follows the SDK 12.6.0 taxonomy and the LATEST request', () => {
  const st = (...rs: any[]) => checkEventsDelivery(base({ http: rs })).status
  it('401/403/404/405 and other 4xx fail; 5xx outside 502-504 fails (dropped after retries)', () => {
    for (const code of [400, 401, 403, 404, 405, 413, 422, 500, 501, 505]) expect(st(ev('http://x/api/v1/events', code)), String(code)).toBe('fail')
  })
  it('408/429/502/503/504 and network errors are warnings (batch kept)', () => {
    for (const code of [408, 429, 502, 503, 504]) expect(st(ev('http://x/api/v1/events', code)), String(code)).toBe('warn')
    expect(st(ev('http://x/api/v1/events', undefined, 1000, [], { error: 'fetch failed' }))).toBe('warn')
  })
  it('an old 2xx does not mask later failures; a later 2xx recovers and mentions the earlier failures', () => {
    expect(st(ev('http://x/api/v1/events', 200, 1000), ev('http://x/api/v1/events', 500, 2000), ev('http://x/api/v1/events', 500, 3000))).toBe('fail')
    const f = checkEventsDelivery(base({ http: [ev('http://x/api/v1/events', 500, 1000), ev('http://x/api/v1/events', 202, 2000)] }))
    expect(f.status).toBe('pass'); expect(f.what).toMatch(/earlier request failed/)
  })
  it('an AbortError (SDK 3 s timeout) is reported as a timeout, not a generic error', () => {
    const f = checkEventsDelivery(base({ http: [ev('http://x/api/v1/events', undefined, 1000, [], { error: 'aborted', errorName: 'AbortError' })] }))
    expect(f.evidence.join(' ')).toContain('timed out')
  })
  it('3xx is not success', () => { expect(st(ev('http://x/api/v1/events', 302))).toBe('warn') })
})

describe('exposure', () => {
  it('is scoped to the CURRENT identity: A\'s exposure does not pass B', () => {
    const http = [ev('http://x/api/v1/events', 202, 1000, exposure('alice'))]
    expect(checkExposure(base({ identity: 'alice', flags: [exp], calls: [call('getExperimentFlag', 'checkout_flow')], http })).status).toBe('pass')
    expect(checkExposure(base({ identity: 'bob', flags: [exp], calls: [call('getExperimentFlag', 'checkout_flow', { identity: 'bob' })], http })).status).not.toBe('pass')
  })
  it('matches the SDK name normalisation (case and spaces)', () => {
    const f = checkExposure(base({ flags: [{ ...exp, name: 'checkout_flow' }], calls: [call('getValue', 'Checkout Flow')] }))
    expect(f.status).toBe('fail')
  })
  it('getExperimentFlag called, batch delivered after it, but no exposure => warn (SDK skipped it), not forever unknown', () => {
    const f = checkExposure(base({ flags: [exp], calls: [call('getExperimentFlag', 'checkout_flow', { at: 500 })], http: [ev('http://x/api/v1/events', 202, 900, [{ event: 'purchase', feature_name: null, identifier: 'u1', value: null }])] }))
    expect(f.status).toBe('warn'); expect(f.fix).toMatch(/cache|de-duplicates/)
  })
  it('errored SDK calls do not count as use', () => {
    expect(checkExposure(base({ flags: [exp], calls: [call('getExperimentFlag', 'checkout_flow', { error: 'boom' })] })).status).toBe('unknown')
  })
  it('disabled flags are not "in use"', () => {
    expect(checkExposure(base({ flags: [{ ...exp, enabled: false }] })).status).toBe('unknown')
  })
  it('chatty getValue calls cannot evict the evidence (aggregated count, one record)', () => {
    const f = checkExposure(base({ flags: [exp], calls: [call('getValue', 'checkout_flow', { count: 600 })] }))
    expect(f.status).toBe('fail'); expect(f.evidence[0]).toContain('600')
  })
  it('when observations were evicted, absence is not reported as a failure', () => {
    expect(checkExposure(base({ flags: [exp], calls: [call('getValue', 'checkout_flow')], dropped: { http: 0, calls: 5 } })).status).toBe('unknown')
  })
})

describe('identity', () => {
  it('a getExperimentFlag call before identify() does not fail forever once a later call has an identity', () => {
    const calls = [call('getExperimentFlag', 'checkout_flow', { identity: null, at: 100 }), call('getExperimentFlag', 'checkout_flow', { identity: 'u1', at: 200 })]
    expect(checkIdentity(base({ calls })).status).toBe('pass')
  })
  it('the latest call without identity fails', () => {
    expect(checkIdentity(base({ identity: null, calls: [call('getExperimentFlag', 'checkout_flow', { identity: null })] })).status).toBe('fail')
  })
})

describe('metric names', () => {
  it('ordinary analytics events are a warning, a near-miss is a failure, empty supplied metrics fall back to server metrics', () => {
    expect(checkMetricNames(base({ metricEvents: ['purchase_completed'], calls: [call('trackEvent', 'page_view')] })).status).toBe('warn')
    expect(checkMetricNames(base({ metricEvents: ['purchase_completed'], calls: [call('trackEvent', 'purchase_complete')] })).status).toBe('fail')
    expect(checkMetricNames(base({ metricEvents: [], server: { warehouseConnected: true, storedEventNames: [], metricEvents: ['purchase_completed'] }, calls: [call('trackEvent', 'purchase_complete')] })).status).toBe('fail')
  })
  it('short names do not produce Levenshtein noise', () => {
    expect(checkMetricNames(base({ metricEvents: ['buy'], calls: [call('trackEvent', 'cry')] })).status).toBe('warn')
  })
  it('errored trackEvent calls are not counted', () => {
    expect(checkMetricNames(base({ metricEvents: ['a_long_metric'], calls: [call('trackEvent', 'a_long_metric', { error: 'reserved' })] })).status).toBe('unknown')
  })
})

describe('buffer and warehouse details', () => {
  it('honours a custom flush interval (no false warn at 15 s with a 60 s interval)', () => {
    const calls = [call('trackEvent', 'x', { at: 80_000 })]
    expect(checkBuffer(base({ calls, flushIntervalMs: 60_000 })).status).toBe('unknown')
    expect(checkBuffer(base({ calls })).status).toBe('warn')
  })
  it('warehouse: an accepted request with no readable event names is unknown, not pass', () => {
    const s = base({ http: [ev('http://x/api/v1/events', 202, 1000, [])], server: { warehouseConnected: true, storedEventNames: ['a'], metricEvents: [], lastEventAt: 5000 } })
    expect(checkWarehouse(s).status).toBe('unknown')
  })
  it('warehouse: warehouseConnected missing/non-boolean is unknown, only explicit false fails', () => {
    expect(diagnose(base({ server: { warehouseConnected: undefined as any, storedEventNames: [], metricEvents: [] } })).find((f) => f.id === 'warehouse')!.status).toBe('unknown')
    expect(diagnose(base({ server: { warehouseConnected: 'no' as any, storedEventNames: [], metricEvents: [] } })).find((f) => f.id === 'warehouse')!.status).toBe('unknown')
  })
})
