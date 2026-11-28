import { createServer } from 'node:http'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { diagnose } from '../src'
import { admin, bootApp, identityInVariant, labReachable, loadLab } from './lab'

const up = await labReachable()
if (!up && process.env.REQUIRE_LAB) throw new Error('REQUIRE_LAB is set but the lab is not reachable: run npm run lab:up') // never skip silently when the lab is required
const d = up ? describe : describe.skip
const get = (fs: any, id: string) => diagnose(fs.snapshot()).find((f) => f.id === id)!

d('Doctor against a real self-hosted Flagsmith (SDK 12.6.0)', () => {
  const lab = loadLab()
  let api: ReturnType<typeof admin>
  let variantId: string
  beforeAll(async () => { api = admin(lab); variantId = await identityInVariant(lab, false) })

  it('variant-name: fails on the unnamed variant, passes after the option key is set (verified fix)', async () => {
    // make sure we start broken (key unset) in case a previous run fixed it
    const feat = (await api('GET', `/projects/${lab.projectId}/features/${lab.featureId}/`)).json
    const opt = feat.multivariate_options[0]
    await api('PUT', `/projects/${lab.projectId}/features/${lab.featureId}/mv-options/${opt.id}/`, { feature: lab.featureId, type: 'unicode', string_value: opt.string_value, key: null, default_percentage_allocation: opt.default_percentage_allocation })

    const app = await bootApp(lab, { identity: variantId })
    app.flagsmith.getExperimentFlag('checkout_flow')
    await app.flagsmith.flushEvents()
    const broken = get(app.fs, 'variant-name')
    expect(broken.status).toBe('fail')
    expect(broken.evidence.join(' ')).toContain('variant=null')
    await app.stop()

    const put = await api('PUT', `/projects/${lab.projectId}/features/${lab.featureId}/mv-options/${opt.id}/`, { feature: lab.featureId, type: 'unicode', string_value: opt.string_value, key: 'one_click', default_percentage_allocation: opt.default_percentage_allocation })
    expect(put.status).toBe(200)
    const app2 = await bootApp(lab, { identity: variantId })
    app2.flagsmith.getExperimentFlag('checkout_flow')
    await app2.flagsmith.flushEvents()
    expect(get(app2.fs, 'variant-name').status).toBe('pass')
    expect(get(app2.fs, 'exposure').status).toBe('pass')
    expect(get(app2.fs, 'events-delivery').status).toBe('pass')
    await app2.stop()
  }, 30_000)

  it('exposure: getValue records no exposure (fail); getExperimentFlag does (pass)', async () => {
    const a = await bootApp(lab, { identity: variantId })
    a.flagsmith.getValue('checkout_flow')
    expect(get(a.fs, 'exposure').status).toBe('fail')
    a.fs.reset()
    a.flagsmith.getExperimentFlag('checkout_flow')
    await a.flagsmith.flushEvents()
    expect(get(a.fs, 'exposure').status).toBe('pass')
    await a.stop()
  }, 30_000)

  it('events-endpoint/delivery: a wrong path is a real 405 from Flagsmith', async () => {
    const a = await bootApp(lab, { identity: variantId, eventsApiUrl: `${lab ? 'http://127.0.0.1:8000' : ''}/nope/` })
    a.flagsmith.getExperimentFlag('checkout_flow')
    await a.flagsmith.flushEvents()
    const f = get(a.fs, 'events-delivery')
    expect(f.status).toBe('fail')
    expect(f.evidence.join(' ')).toMatch(/\b40[45]\b/)
    await a.stop()
  }, 30_000)

  describe('401 from a stand-in "Cloud" events server (local stub, not Flagsmith Cloud)', () => {
    let srv: ReturnType<typeof createServer>, port = 0
    beforeAll(async () => { srv = createServer((_, r) => { r.statusCode = 401; r.end('{}') }); await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok)); port = (srv.address() as any).port })
    afterAll(() => srv.close())
    it('the SDK disables tracking and the Doctor says so', async () => {
      const a = await bootApp(lab, { identity: variantId, eventsApiUrl: `http://127.0.0.1:${port}/` })
      a.flagsmith.getExperimentFlag('checkout_flow')
      await a.flagsmith.flushEvents()
      a.flagsmith.trackEvent('purchase_completed')
      await a.flagsmith.flushEvents()
      expect(get(a.fs, 'events-delivery').status).toBe('fail')
      expect(a.fs.snapshot().http.filter((h) => h.kind === 'events')).toHaveLength(1) // second flush made no request: tracking disabled
      await a.stop()
    }, 30_000)
  })

  it('metric-names: purchase_complete vs the real metric purchase_completed', async () => {
    const metrics = (await api('GET', `/environments/${lab.envKey}/experiment-metrics/`)).json
    const names = (metrics.results ?? metrics).map((m: any) => m.definition.event)
    expect(names).toContain('purchase_completed')
    const a = await bootApp(lab, { identity: variantId, metricEvents: names })
    a.flagsmith.trackEvent('purchase_complete')
    expect(get(a.fs, 'metric-names').status).toBe('fail')
    a.fs.reset(); a.flagsmith.trackEvent('purchase_completed')
    expect(get(a.fs, 'metric-names').status).toBe('pass')
    await a.stop()
  }, 30_000)

  it('events-enabled: enableEvents off on a running experiment is a fail', async () => {
    const a = await bootApp(lab, { identity: variantId, enableEvents: false })
    expect(get(a.fs, 'events-enabled').status).toBe('fail')
    await a.stop()
  }, 30_000)
})
