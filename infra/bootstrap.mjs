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
console.log(JSON.stringify({ baseUrl: BASE, envKey: state.envKey, eventsApiUrl: `${BASE}/api/`, flag: 'checkout_flow', experimentId: state.experimentId }, null, 2))
console.log(`Secrets (admin token) written to ${FILE} (outside the repo, mode 600).`)
