# Verified facts

Stack: `flagsmith/flagsmith:2.295.2` + `postgres:15.5-alpine` (`infra/docker-compose.yml`), SDK `@flagsmith/flagsmith@12.6.0` (pinned), Flagsmith CLI 2.0.0. Each item says how it is known:

- **[test: file]** reproduced by an automated test in this repo against the live lab.
- **[manual]** observed by hand against the lab on 2026-11-28; no automated test.
- **[bundle]** read from the SDK's shipped source (`index.js` / `.d.ts`); not exercised end to end.
- **[docs]** stated by Flagsmith's documentation; not re-tested.

## Self-hosting
- Postgres + one Flagsmith container uses about 400 MB RAM and is healthy 35-60 s after `up`. **[manual]** (`docker stats`; `up --wait` is exercised by `npm run lab:up`)
- `EXPERIMENTATION_ENABLED=true` is required. **[docs]**
- The "Flagsmith database" warehouse is created with `POST /api/v1/environments/<key>/warehouse-connections/ {"warehouse_type":"postgres","config":{"source":"flagsmith_database"}}`; `warehouse_type:"flagsmith"` is rejected. **[test: infra/bootstrap.mjs, run by every lab:up]**
- Metric definition body is `{"version":1,"event":"<name>"}`; experiment `feature_state_value.type` is `string`. **[test: infra/bootstrap.mjs]**
- SDK events URL for this setup is the API URL ending in `/api/` (the SDK appends `v1/events`); events appear in `GET .../warehouse-connections/<id>/events/`. **[test: doctor.integration.test.ts]** (`$flag_exposure`, `purchase_completed`)
- Free-plan organisations reject a second project (`POST /projects/` returned 403). **[manual]** The cause is not confirmed; `MAX_PROJECTS_IN_FREE_PLAN=5` did not lift it.

## SDK 12.6.0 (all marked `@experimental @internal` in its types)
- `enableEvents`, `eventProcessorConfig.{eventsApiUrl,maxBuffer,flushInterval}`, `trackEvent`, `trackExposureEvent`, `getExperimentFlag`, `flushEvents`, `close` exist. **[bundle]**
- `eventProcessorConfig` without `enableEvents` throws at init; `trackEvent('$...')` throws (reserved). **[manual]**
- Default events URL is Flagsmith Cloud (`https://events.api.flagsmith.com/`). **[bundle]** Not exercised against Cloud: a unit test covers the Doctor's reaction (`doctor.unit.test.ts`), the SDK side is read from the bundle.
- Request: `POST <eventsApiUrl>v1/events`, headers `X-Environment-Key`, `Flagsmith-SDK-User-Agent`, body `{events:[{event,feature_name,identifier,value,traits,metadata,timestamp}]}`. **[bundle]**
- Delivery rules: 401/403 disable tracking for the page lifetime; 408/429/502/503/504 and network errors are retried up to 3 times and the batch is kept; other 4xx and 5xx are dropped. **[bundle]**; the Doctor's reaction to 400, 401, 403, 404, 405, 429, 500, 503, timeout and dropped connections is **[test: fault.integration.test.ts]**. Whether the SDK really stops after a 401 is **[test: doctor.integration.test.ts]**.
- `getExperimentFlag` records `$flag_exposure` only when events are on, identity set, flag exists and enabled, `inExperiment`, and flags came from the server; `getValue` never records one. **[bundle]**; the getValue-vs-getExperimentFlag outcome is **[test: doctor.integration.test.ts]**. Repeated exposures are de-duplicated. **[test: fault.integration.test.ts]**
- The init option `fetch` is real (typed `any`) and is handed to the events processor. In Node the default HTTP layer needs `XMLHttpRequest`, so Node callers pass `fetch: globalThis.fetch`. **[manual]**
- The retry back-off timer is `unref`'d, so a Node script awaiting `flushEvents()` against a dead endpoint can exit silently. **[manual]**

## A real silent failure the Doctor detects and can fix
- A multivariate option created without a `key` is served with `variant: null`; the exposure for that identity carries an empty value and the exposures endpoint buckets it under `""`. **[test: doctor.integration.test.ts (variant-name)]**
- Fix: `PUT /api/v1/projects/<p>/features/<f>/mv-options/<o>/` with `{"feature":<f>,"type":"unicode","string_value":"one_click","key":"one_click","default_percentage_allocation":50}` makes `variant` come back as `one_click`. **[test: doctor.integration.test.ts, skill.test.mjs]**
- `PATCH` on that route returns HTTP 500 (`KeyError: 'feature'`), so `flagsmith feature variant update --key` fails. **[manual]** The key cannot be set at feature-creation time (ignored). **[manual]**

## Flagsmith CLI 2.0.0 (used by the skill)
- Self-hosted credentials are host-scoped (`FLAGSMITH_API_KEY_127_0_0_1_8000`); legacy user tokens are rejected, a Master API key is required; `auth status` does not validate the key against the server; the CLI can print `Error:` and exit 0. **[test: skill.test.mjs (auth, cli_missing)]** / **[manual]**
- `flagsmith evaluate --json` returns `{flags:{<name>:{name,enabled,value,reason}}}` (no variant name). **[test: skill.test.mjs]**

## Limits
- Warehouse persistence is only observable through the admin API, not from the browser; the Doctor compares event names and recency, not individual events.
- Experiment results need >=50 identities and >=5 conversions per variant and refresh at most every 5 minutes. **[docs]**
- Flagsmith Cloud and Node versions below 20.11 are untested.
