// Idempotent seed for a fresh local Flagsmith (see infra/docker-compose.yml).
// Creates: admin user, org, project, Development environment, Flagsmith-database warehouse,
// flag `checkout_flow` (control "standard" / variant "one_click", variant NAME deliberately unset),
// metric `purchase_completed`, and a started experiment. Writes ~/.config/flagscope/lab.json (outside the repo).
import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync, existsSync, chmodSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

const BASE = process.env.FLAGSMITH_URL ?? 'http://127.0.0.1:8000'
const API = `${BASE}/api/v1`
// Credentials live OUTSIDE the repository (override with FLAGSCOPE_LAB_FILE).
const FILE = process.env.FLAGSCOPE_LAB_FILE ?? join(homedir(), '.config/flagscope/lab.json')
mkdirSync(dirname(FILE), { recursive: true, mode: 0o700 })
const state = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : {}
const save = () => { writeFileSync(FILE, JSON.stringify(state, null, 2), { mode: 0o600 }); chmodSync(FILE, 0o600) }

// Wait for the API: `docker compose up -d` returns before Flagsmith has finished migrating (~35-60 s).
const waitHealthy = async (seconds = 180) => {
  for (let i = 0; i < seconds / 3; i++) {
    try { if ((await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(2500) })).ok) return } catch { /* not up yet */ }
    if (i === 0) console.log(`Waiting for Flagsmith at ${BASE} (first start takes up to a minute)...`)
    await new Promise((r) => setTimeout(r, 3000))
  }
  console.error(`Flagsmith did not become healthy at ${BASE}. Is Docker running? Try: docker compose -f infra/docker-compose.yml logs flagsmith`); process.exit(1)
}
await waitHealthy()

const call = async (method, path, body, auth = true) => {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(auth && state.token ? { Authorization: `Token ${state.token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let json; try { json = text ? JSON.parse(text) : null } catch { json = text }
  return { ok: res.ok, status: res.status, json }
}
const must = (r, what) => { if (!r.ok) throw new Error(`${what} failed: ${r.status} ${JSON.stringify(r.json).slice(0, 300)}`); return r.json }

// A stored token that no longer works means the database was recreated (e.g. `down -v`) but lab.json survived.
if (state.token) {
  const me = await call('GET', '/organisations/')
  if (me.status === 401 || me.status === 403) { console.error(`Stored credentials in ${FILE} do not match this Flagsmith (database was reset?). Run: npm run lab:reset`); process.exit(1) }
}
if (!state.token) {
  state.email = 'admin@flagscope.local'
  state.password = randomBytes(12).toString('base64url')
  const signup = await call('POST', '/auth/users/', { email: state.email, first_name: 'Flagscope', last_name: 'Lab', password: state.password, re_password: state.password, sign_up_type: 'NO_INVITE' }, false)
  state.token = must(signup, 'signup').key
  save()
}
if (!state.orgId) { state.orgId = must(await call('POST', '/organisations/', { name: 'Flagscope Lab' }), 'org').id; save() }
if (!state.projectId) { state.projectId = must(await call('POST', '/projects/', { name: 'checkout-lab', organisation: state.orgId }), 'project').id; save() }
if (!state.envKey) { const e = must(await call('POST', '/environments/', { name: 'Development', project: state.projectId }), 'environment'); state.envKey = e.api_key; save() }
const wh = must(await call('GET', `/environments/${state.envKey}/warehouse-connections/`), 'list warehouse')
if (!wh.length) must(await call('POST', `/environments/${state.envKey}/warehouse-connections/`, { warehouse_type: 'postgres', config: { source: 'flagsmith_database' } }), 'warehouse')
if (!state.featureId) {
  state.featureId = must(await call('POST', `/projects/${state.projectId}/features/`, { name: 'checkout_flow', type: 'MULTIVARIATE', initial_value: 'standard', default_enabled: true, multivariate_options: [{ type: 'unicode', string_value: 'one_click', default_percentage_allocation: 50 }] }), 'feature').id
  state.optionId = (await call('GET', `/projects/${state.projectId}/features/${state.featureId}/`)).json.multivariate_options[0].id
  save()
}
if (!state.metricId) { state.metricId = must(await call('POST', `/environments/${state.envKey}/experiment-metrics/`, { name: 'purchase_completed', aggregation: 'occurrence', direction: 'up', definition: { version: 1, event: 'purchase_completed' } }), 'metric').id; save() }
if (!state.experimentId) {
  state.experimentId = must(await call('POST', `/environments/${state.envKey}/experiments/`, {
    feature: state.featureId, name: 'Checkout one-click', hypothesis: 'One-click checkout raises purchase completion',
    metrics: [{ metric: state.metricId, expected_direction: 'increase' }],
    experiment_rollout: { enabled: true, rollout_percentage: 100, feature_state_value: { type: 'string', value: 'standard' }, multivariate_feature_state_values: [{ multivariate_feature_option: state.optionId, percentage_allocation: 50 }] },
  }), 'experiment').id
  must(await call('POST', `/environments/${state.envKey}/experiments/${state.experimentId}/start/`), 'start experiment')
  save()
}
// Master API key: needed by the official Flagsmith CLI (skill tests, benchmark, media capture). Legacy user tokens are rejected by the CLI.
if (!state.masterKey) { const k = must(await call('POST', `/organisations/${state.orgId}/master-api-keys/`, { name: 'flagscope-lab-cli' }), 'master api key'); state.masterKey = k.key; save() }
console.log(JSON.stringify({ baseUrl: BASE, envKey: state.envKey, eventsApiUrl: `${BASE}/api/`, flag: 'checkout_flow', experimentId: state.experimentId }, null, 2))
console.log(`Secrets (admin token) written to ${FILE} (outside the repo, mode 600).`)
