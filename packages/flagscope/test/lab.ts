import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createFlagsmithInstance } from '@flagsmith/flagsmith'
import { instrument } from '../src'

export const LAB_FILE = process.env.FLAGSCOPE_LAB_FILE ?? join(homedir(), '.config/flagscope/lab.json')
export const loadLab = () => (existsSync(LAB_FILE) ? JSON.parse(readFileSync(LAB_FILE, 'utf8')) : null)
export const BASE = process.env.FLAGSMITH_URL ?? 'http://127.0.0.1:8000'

export async function labReachable() {
  // generous timeout + retries: a busy machine must not turn into a silent skip
  for (let i = 0; i < 3; i++) { try { if ((await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(6000) })).ok) return !!loadLab() } catch { /* retry */ } }
  return false
}

export const admin = (lab: any) => async (method: string, path: string, body?: unknown) => {
  const res = await fetch(`${BASE}/api/v1${path}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Token ${lab.token}` }, body: body ? JSON.stringify(body) : undefined })
  const text = await res.text()
  return { status: res.status, json: text ? JSON.parse(text) : null }
}

export interface AppOpts { identity?: string; eventsApiUrl?: string; enableEvents?: boolean; metricEvents?: string[] }
/** A small "app": a real Flagsmith SDK instance wired through Flagscope's fetch wrapper. */
export async function bootApp(lab: any, o: AppOpts = {}) {
  const flagsmith: any = createFlagsmithInstance()
  const fs = instrument(flagsmith, { apiUrl: `${BASE}/api/v1/`, sdkVersion: '12.6.0', metricEvents: o.metricEvents, fetch: globalThis.fetch as any })
  await flagsmith.init({
    environmentID: lab.envKey, api: `${BASE}/api/v1/`, fetch: fs.fetch, identity: o.identity ?? 'shopper_0001',
    enableEvents: o.enableEvents ?? true,
    ...(o.enableEvents === false ? {} : { eventProcessorConfig: { eventsApiUrl: o.eventsApiUrl ?? `${BASE}/api/`, flushInterval: 0, requestTimeoutMs: 800, retryBackoffMs: 5 } }),
  })
  return { flagsmith, fs, stop: () => flagsmith.close(500) }
}
/** Find an identity bucketed into the non-control variant of checkout_flow. */
export async function identityInVariant(lab: any, wantControl: boolean) {
  for (let i = 1; i < 60; i++) {
    const id = `probe_${i}`
    const r = await fetch(`${BASE}/api/v1/identities/?identifier=${id}`, { headers: { 'X-Environment-Key': lab.envKey } })
    const flag = (await r.json()).flags.find((f: any) => f.feature.name === 'checkout_flow')
    if ((flag.variant === 'control') === wantControl && (wantControl || flag.feature_state_value !== 'standard')) return id
  }
  throw new Error('no identity found')
}
