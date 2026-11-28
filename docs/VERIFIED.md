# Verified facts (tested 2026-11-28 against a real self-hosted Flagsmith)

Stack: `flagsmith/flagsmith:2.295.2` + `postgres:15.5-alpine` (infra/docker-compose.yml), SDK `@flagsmith/flagsmith@12.6.0` (pinned).
Everything below was observed by running it, not read from docs. Reproduce with `infra/bootstrap.mjs` and the probes in `packages/flagscope/test/`.

## Self-hosting
- Minimal stack is Postgres + one Flagsmith container: ~400 MB RAM total (measured with `docker stats`), healthy ~35-50 s after `up`.
- `EXPERIMENTATION_ENABLED=true` is required. The "Flagsmith database" warehouse is created with
  `POST /api/v1/environments/<key>/warehouse-connections/ {"warehouse_type":"postgres","config":{"source":"flagsmith_database"}}`
  (`warehouse_type:"flagsmith"` is rejected). Status returns `connected` immediately.
- Metric definition body is `{"version":1,"event":"<name>"}`. Experiment `feature_state_value.type` is `string`, not `unicode`.
- SDK events URL for this setup is the API URL ending in `/api/`; the SDK appends `v1/events`. Events then appear in
  `GET /api/v1/environments/<key>/warehouse-connections/<id>/events/` (verified: `$flag_exposure`, `purchase_completed`).

## SDK 12.6.0 (all marked `@experimental @internal` in its types)
- `enableEvents`, `eventProcessorConfig.{eventsApiUrl,maxBuffer,flushInterval}`, `trackEvent`, `trackExposureEvent`, `getExperimentFlag`, `flushEvents`, `close` exist.
- `eventProcessorConfig` without `enableEvents` throws at init: `eventProcessorConfig requires enableEvents: true.`
- `trackEvent('$...')` throws: event names starting with `$` are reserved.
- Default events URL is `https://events.api.flagsmith.com/` (Cloud). A self-hosted key sent there is refused.
- Request: `POST <eventsApiUrl>v1/events`, headers `X-Environment-Key`, `Flagsmith-SDK-User-Agent`; body `{events:[{event,feature_name,identifier,value,traits,metadata,timestamp}]}`.
- Delivery rules (from the shipped bundle): 401/403 => tracking is disabled for the page lifetime (log `Events: environment key refused ... stopping event tracking`);
  408/429/502/503/504 and 5xx => up to 3 attempts, then the batch is kept for the next flush; other 4xx (we saw 405) => batch dropped.
- Observed log lines (SDK `enableLogs:true`): `Events: request failed` (x3) + `flush failed, kept N events`; `unexpected status 405` + `dropped N events`;
  `getExperimentFlag called without an identity ... No exposure recorded.`; `... which does not exist. No exposure recorded.`.
- `getExperimentFlag` records `$flag_exposure` only when: events enabled, identity set, flag exists and enabled, `flag.experiment.inExperiment`, and flags came from the server. `getValue` never records one.
- The init option `fetch` is real (typed `any`) and is handed to the events processor. In Node the default HTTP layer needs `XMLHttpRequest`, so Node callers must pass `fetch: globalThis.fetch`.
- Node quirk: the retry back-off timer is `unref`'d, so a script that only awaits `flushEvents()` against a dead endpoint can exit silently.

## A real silent failure we found and can fix (the Doctor's "variant name" check)
- A multivariate option created without a `key` is served with `variant: null` in the identities response (control is named `control`).
- Result: for that identity `getExperimentFlag` fires an exposure with an empty value; the exposures endpoint buckets it under `""` instead of a variant name.
- Fix, verified: `PUT /api/v1/projects/<p>/features/<f>/mv-options/<o>/` with `{"feature":<f>,"type":"unicode","string_value":"one_click","key":"one_click","default_percentage_allocation":50}`
  makes `variant` come back as `one_click`. (`PATCH` returns HTTP 500, `KeyError: 'feature'`, seen on 2.295.2.)
- The `key` cannot be set at feature-creation time (it is ignored); it needs the follow-up PUT.

## Not verified / limits
- Warehouse persistence is only observable through the admin API (event names list), not from the browser.
- Experiment results need >=50 identities and >=5 conversions per variant and refresh at most every 5 minutes (from Flagsmith's docs, not re-tested).
- The Flagsmith CLI used by the Track 04 skill has not been checked yet.
