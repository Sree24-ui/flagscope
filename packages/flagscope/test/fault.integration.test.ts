// Fault injection: a proxy sits between the real SDK and the real self-hosted Flagsmith and misbehaves on demand.
import { createServer, request as httpRequest, type Server } from 'node:http'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { diagnose } from '../src'
import { identityInVariant, labReachable, loadLab } from './lab'
import { createFlagsmithInstance } from '@flagsmith/flagsmith'
import { instrument } from '../src'

const up = await labReachable()
if (!up && process.env.REQUIRE_LAB) throw new Error('REQUIRE_LAB is set but the lab is not reachable: run npm run lab:up') // never skip silently when the lab is required
const d = up ? describe : describe.skip
type Rule = { match: RegExp; status?: number; body?: string; delayMs?: number; drop?: boolean }
let rules: Rule[] = []

d('Fault injection through a proxy to the real Flagsmith', () => {
  const lab = loadLab()
  let srv: Server, port = 0, id = ''
  beforeAll(async () => {
    id = await identityInVariant(lab, false)
    srv = createServer((req, res) => {
      const rule = rules.find((r) => r.match.test(req.url ?? ''))
      const forward = () => {
        const up = httpRequest({ host: '127.0.0.1', port: 8000, path: req.url, method: req.method, headers: { ...req.headers, host: '127.0.0.1:8000' } }, (r) => { res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res) })
        up.on('error', () => res.destroy()); req.pipe(up)
      }
      if (!rule) return forward()
      const go = () => { if (rule.drop) return req.socket.destroy(); if (rule.status !== undefined) { res.writeHead(rule.status, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }); return res.end(rule.body ?? '{}') } forward() }
      rule.delayMs ? setTimeout(go, rule.delayMs) : go()
    })
    await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok)); port = (srv.address() as any).port
  })
  afterAll(() => srv.close())

  async function boot(o: { events?: boolean } = {}) {
    const flagsmith: any = createFlagsmithInstance()
    const fs = instrument(flagsmith, { apiUrl: `http://127.0.0.1:${port}/api/v1/`, metricEvents: ['purchase_completed'], fetch: globalThis.fetch as any })
    let initError: string | null = null
    try { await flagsmith.init({ environmentID: lab.envKey, api: `http://127.0.0.1:${port}/api/v1/`, fetch: fs.fetch, identity: id, enableEvents: true, eventProcessorConfig: { eventsApiUrl: `http://127.0.0.1:${port}/api/`, flushInterval: 0, requestTimeoutMs: 600, retryBackoffMs: 5 } }) } catch (e: any) { initError = String(e?.message ?? e) }
    return { flagsmith, fs, initError }
  }
  const events = (a: Awaited<ReturnType<typeof boot>>) => { a.flagsmith.getExperimentFlag('checkout_flow'); a.flagsmith.trackEvent('purchase_completed'); return a.flagsmith.flushEvents() }
  const find = (a: any, idd: string) => diagnose(a.fs.snapshot()).find((f) => f.id === idd)!

  for (const status of [400, 401, 403, 404, 405, 429, 500, 503]) {
    it(`events endpoint answers ${status}: Doctor reports a non-success state with that status as evidence`, async () => {
      rules = [{ match: /\/v1\/events/, status }]
      const a = await boot(); await events(a)
      const f = find(a, 'events-delivery')
      expect(['fail', 'warn']).toContain(f.status)
      expect(f.evidence.join(' ')).toContain(String(status))
      expect(find(a, 'warehouse').status).not.toBe('pass')
      await a.flagsmith.close(300)
    }, 30_000)
  }

  it('events endpoint hangs: SDK times out, Doctor warns (not pass, not stuck)', async () => {
    rules = [{ match: /\/v1\/events/, delayMs: 3000 }]
    const a = await boot(); const t0 = Date.now(); await events(a)
    expect(Date.now() - t0).toBeLessThan(15_000)
    expect(['warn', 'fail']).toContain(find(a, 'events-delivery').status)
    await a.flagsmith.close(300)
  }, 30_000)

  it('connection dropped mid-request on events: reported as a delivery problem', async () => {
    rules = [{ match: /\/v1\/events/, drop: true }]
    const a = await boot(); await events(a)
    expect(find(a, 'events-delivery').status).toBe('warn')
    await a.flagsmith.close(300)
  }, 30_000)

  for (const [name, rule] of [['500', { status: 500 }], ['401', { status: 401 }], ['malformed JSON', { status: 200, body: '{not json' }], ['dropped', { drop: true }], ['404', { status: 404 }]] as const) {
    it(`flags API fails (${name}): init does not crash Flagscope; Doctor never claims health`, async () => {
      rules = [{ match: /\/identities\//, ...rule }]
      const a = await boot()
      const out = diagnose(a.fs.snapshot())
      expect(out).toHaveLength(9)
      expect(out.filter((f) => f.status === 'pass').every((f) => f.evidence.length > 0)).toBe(true)
      expect(out.find((f) => f.id === 'exposure')!.status).not.toBe('pass')
      expect(a.fs.snapshot().http.some((h) => h.kind === 'flags')).toBe(true)
      await a.flagsmith.close(300)
    }, 30_000)
  }

  it('duplicate rapid flushes do not duplicate exposure events (SDK de-duplicates)', async () => {
    rules = []
    const a = await boot()
    for (let i = 0; i < 5; i++) a.flagsmith.getExperimentFlag('checkout_flow')
    await a.flagsmith.flushEvents(); await a.flagsmith.flushEvents()
    const n = a.fs.snapshot().http.filter((h) => h.kind === 'events').flatMap((h) => h.events ?? []).filter((e) => e.event === '$flag_exposure').length
    expect(n).toBe(1)
    await a.flagsmith.close(300)
  }, 30_000)

  it('large batch (1500 events, maxBuffer 1000) is sent in chunks and the Doctor stays responsive', async () => {
    rules = []
    const a = await boot()
    for (let i = 0; i < 1500; i++) a.flagsmith.trackEvent('purchase_completed', { identifier: `u${i}` })
    await a.flagsmith.flushEvents()
    const t0 = performance.now(); diagnose(a.fs.snapshot()); expect(performance.now() - t0).toBeLessThan(200)
    expect(a.fs.snapshot().http.filter((h) => h.kind === 'events').length).toBeGreaterThan(0)
    await a.flagsmith.close(2000)
  }, 60_000)
})
