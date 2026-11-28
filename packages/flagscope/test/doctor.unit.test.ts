import { describe, expect, it } from 'vitest'
import { diagnose, checkEventsEndpoint, checkMetricNames, checkExposure, summarise } from '../src'
import type { Snapshot } from '../src'

const base = (o: Partial<Snapshot> = {}): Snapshot => ({ now: 100_000, eventsEnabled: true, identity: 'u1', flags: [], http: [], calls: [], logs: [], ...o })
const ev = (url: string, status: number, events: any[] = []) => ({ id: 1, at: 1, kind: 'events' as const, method: 'POST', url, status, events })
const status = (s: Snapshot, id: string) => diagnose(s).find((f) => f.id === id)!.status

describe('Doctor checks on synthetic snapshots', () => {
  it('flags the default Cloud events host when flags are self-hosted', () => {
    const f = checkEventsEndpoint(base({ apiUrl: 'https://flags.mycorp.dev/api/v1/', http: [ev('https://events.api.flagsmith.com/v1/events', 401)] }))
    expect(f.status).toBe('fail')
    expect(f.what).toContain('events.api.flagsmith.com')
  })
  it('does not flag Cloud events when flags are on Cloud too', () => {
    expect(checkEventsEndpoint(base({ apiUrl: 'https://edge.api.flagsmith.com/api/v1/', http: [ev('https://events.api.flagsmith.com/v1/events', 200)] })).status).toBe('pass')
  })
  it('401/403 is a fail, 404/405 is a fail, 5xx only is a warn, 2xx is a pass', () => {
    expect(status(base({ http: [ev('http://x/api/v1/events', 401)] }), 'events-delivery')).toBe('fail')
    expect(status(base({ http: [ev('http://x/api/v1/events', 405)] }), 'events-delivery')).toBe('fail')
    expect(status(base({ http: [ev('http://x/api/v1/events', 503)] }), 'events-delivery')).toBe('warn')
    expect(status(base({ http: [ev('http://x/api/v1/events', 200)] }), 'events-delivery')).toBe('pass')
  })
  it('events disabled is a fail only when an experiment flag exists', () => {
    const flag = { name: 'f', enabled: true, value: 'a', variant: 'control', experiment: { id: 1, name: 'e', inExperiment: true } }
    expect(status(base({ eventsEnabled: false, flags: [flag] }), 'events-enabled')).toBe('fail')
    expect(status(base({ eventsEnabled: false }), 'events-enabled')).toBe('unknown')
  })
  it('getValue without getExperimentFlag is a fail; with an accepted exposure it passes', () => {
    const flag = { name: 'f', enabled: true, value: 'a', variant: 'control', experiment: { id: 1, name: 'e', inExperiment: true } }
    expect(checkExposure(base({ flags: [flag], calls: [{ at: 1, api: 'getValue', name: 'f' }] })).status).toBe('fail')
    const ok = base({ flags: [flag], calls: [{ at: 1, api: 'getExperimentFlag', name: 'f' }], http: [ev('http://x/api/v1/events', 200, [{ event: '$flag_exposure', feature_name: 'f', identifier: 'u1', value: 'control' }])] })
    expect(checkExposure(ok).status).toBe('pass')
  })
  it('never passes without evidence: no experiment data stays unknown', () => {
    const s = summarise(diagnose(base()))
    expect(s.fail).toBe(0)
    expect(diagnose(base()).filter((f) => f.status === 'pass').every((f) => f.evidence.length > 0)).toBe(true)
  })
  it('metric name check suggests the near match and refuses to guess without metrics', () => {
    const calls = [{ at: 1, api: 'trackEvent' as const, name: 'purchase_complete' }]
    const f = checkMetricNames(base({ calls, metricEvents: ['purchase_completed'] }))
    expect(f.status).toBe('fail')
    expect(f.evidence.join(' ')).toContain('looks like "purchase_completed"')
    expect(checkMetricNames(base({ calls })).status).toBe('unknown')
  })
  it('warehouse never passes on names alone when the endpoint rejected the events', () => {
    const s = base({ http: [ev('http://x/v1/events', 405, [{ event: 'a', feature_name: null, identifier: 'u', value: null }])], server: { warehouseConnected: true, storedEventNames: ['a'], metricEvents: [] } })
    expect(status(s, 'warehouse')).toBe('unknown')
  })
  it('warehouse is "not provable yet" (unknown, not a warning) when the newest stored event predates the accepted request', () => {
    const s = base({ http: [{ ...ev('http://x/api/v1/events', 200, [{ event: 'a', feature_name: null, identifier: 'u', value: null }]), at: 1_000_000 }], server: { warehouseConnected: true, storedEventNames: ['a'], metricEvents: [], lastEventAt: 100 } })
    expect(status(s, 'warehouse')).toBe('unknown')
  })
  it('warehouse is unknown from the browser; passes only with accepted events, names AND recency', () => {
    expect(status(base(), 'warehouse')).toBe('unknown')
    const http = [{ ...ev('http://x/api/v1/events', 200, [{ event: 'a', feature_name: null, identifier: 'u', value: null }]), at: 1000 }]
    expect(status(base({ http, server: { warehouseConnected: true, storedEventNames: ['a'], metricEvents: [] } }), 'warehouse')).toBe('unknown') // names alone are not enough
    expect(status(base({ http, server: { warehouseConnected: true, storedEventNames: ['a'], metricEvents: [], lastEventAt: 2000 } }), 'warehouse')).toBe('pass')
    expect(status(base({ http, server: { warehouseConnected: true, storedEventNames: [], metricEvents: [], lastEventAt: 2000 } }), 'warehouse')).toBe('fail')
    expect(status(base({ http, server: { warehouseConnected: false, storedEventNames: [], metricEvents: [] } }), 'warehouse')).toBe('fail')
  })
})
