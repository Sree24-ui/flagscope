import { describe, expect, it } from 'vitest'
import { instrument } from '../src'

const res = (status: number) => ({ status, ok: status < 300 })
const mk = (over: Record<string, any> = {}) => ({ eventsEnabled: true, getAllFlags: () => ({}), getValue: (n: string) => n, getExperimentFlag: (n: string) => ({ value: n }), trackEvent: () => {}, flushEvents: async () => {}, ...over })

describe('instrument(): fetch wrapper', () => {
  it('records outcomes for string, URL and Request-like inputs without throwing', async () => {
    const f = mk(), seen: string[] = []
    const i = instrument(f as any, { fetch: async (u: any) => { seen.push(String(u?.url ?? u)); return res(202) } })
    await i.fetch('http://x/api/v1/events', { method: 'POST', body: JSON.stringify({ events: [{ event: 'a', identifier: 'u' }] }) })
    await i.fetch(new URL('http://x/api/v1/events'), { method: 'POST', body: '{}' })
    await i.fetch({ url: 'http://x/api/v1/identities/?identifier=secret-user' } as any)
    const snap = i.snapshot()
    expect(snap.http).toHaveLength(3)
    expect(snap.http.map((h) => h.kind)).toEqual(['events', 'events', 'flags'])
    expect(snap.http[0]!.events![0]!.event).toBe('a')
  })
  it('never stores header values, key query params or request bodies other than event names', async () => {
    const i = instrument(mk() as any, { fetch: async () => res(200) })
    await i.fetch('http://x/api/v1/identities/?identifier=alice&key=SECRETKEY', { headers: { 'X-Environment-Key': 'ENVSECRET', Authorization: 'Token TOPSECRET' } })
    const dump = JSON.stringify(i.snapshot())
    for (const s of ['ENVSECRET', 'TOPSECRET', 'SECRETKEY']) expect(dump).not.toContain(s)
    expect(dump).not.toContain('alice') // identifier query value is redacted in the stored URL
  })
  it('records network errors and rethrows them unchanged', async () => {
    const i = instrument(mk() as any, { fetch: async () => { throw new TypeError('fetch failed') } })
    await expect(i.fetch('http://x/api/v1/events', { method: 'POST', body: '{}' })).rejects.toThrow('fetch failed')
    expect(i.snapshot().http[0]).toMatchObject({ kind: 'events', error: 'fetch failed' })
  })
  it('survives a non-JSON events body and an events body with junk entries', async () => {
    const i = instrument(mk() as any, { fetch: async () => res(200) })
    await i.fetch('http://x/api/v1/events', { method: 'POST', body: 'not json' })
    await i.fetch('http://x/api/v1/events', { method: 'POST', body: JSON.stringify({ events: [null, 5, 'x', { event: 'ok' }] }) })
    expect(() => i.snapshot()).not.toThrow()
  })
  it('keeps at most `limit` records (no unbounded growth)', async () => {
    const i = instrument(mk() as any, { limit: 10, fetch: async () => res(200) })
    for (let n = 0; n < 200; n++) await i.fetch('http://x/api/v1/identities/')
    expect(i.snapshot().http).toHaveLength(10)
  })
  it('concurrent requests all get distinct ids', async () => {
    const i = instrument(mk() as any, { fetch: async () => { await new Promise((r) => setTimeout(r, 5)); return res(200) } })
    await Promise.all(Array.from({ length: 25 }, () => i.fetch('http://x/api/v1/identities/')))
    expect(new Set(i.snapshot().http.map((h) => h.id)).size).toBe(25)
  })
})

describe('instrument(): method wrappers', () => {
  it('records calls, passes results through and records thrown errors', () => {
    const f: any = mk({ trackEvent: () => { throw new Error('reserved') } })
    const i = instrument(f)
    expect(f.getValue('flag_a')).toBe('flag_a')
    expect(() => f.trackEvent('$x')).toThrow('reserved')
    const c = i.snapshot().calls
    expect(c.map((x) => x.api)).toEqual(['getValue', 'trackEvent'])
    expect(c[1]!.error).toBe('reserved')
  })
  it('instrumenting the same instance twice returns the same observer (no blind copy, no double-record)', () => {
    const f: any = mk()
    const a = instrument(f), b = instrument(f, { apiUrl: 'http://later/' })
    f.getValue('x')
    expect(b).toBe(a); expect(a.snapshot().calls).toHaveLength(1); expect(a.snapshot().apiUrl).toBe('http://later/')
  })
  it('reset() clears observations; subscribe() fires and unsubscribes', () => {
    const f: any = mk(); const i = instrument(f); let n = 0; const off = i.subscribe(() => n++)
    f.getValue('x'); expect(n).toBe(1); i.reset(); expect(i.snapshot().calls).toHaveLength(0); off(); f.getValue('y'); expect(n).toBe(2)
  })
  it('tolerates an SDK whose getAllFlags throws or returns junk', () => {
    expect(() => instrument(mk({ getAllFlags: () => { throw new Error('boom') } }) as any).snapshot()).not.toThrow()
    expect(() => instrument(mk({ getAllFlags: () => ({ a: null, b: 5, c: { enabled: true } }) }) as any).snapshot()).not.toThrow()
    expect(() => instrument({} as any).snapshot()).not.toThrow()
  })
  it('dispose() stops the console tap and restores console.log', () => {
    const orig = console.log; const i = instrument(mk() as any, { tapConsole: true })
    expect(console.log).not.toBe(orig); i.dispose(); expect(console.log).toBe(orig)
  })
})
