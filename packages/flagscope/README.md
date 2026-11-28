# flagscope

In-app devtools and **Experiment Doctor** for the Flagsmith JS SDK. It watches what your page's SDK really did (calls and HTTP responses) and tells you, with evidence, why an experiment is silently recording nothing.

```ts
import flagsmith from '@flagsmith/flagsmith'
import { mountFlagscope } from 'flagscope'

const scope = mountFlagscope(flagsmith, { sdkVersion: '12.6.0', metricEvents: ['purchase_completed'] })
await flagsmith.init({
  environmentID: '<sdk key>',
  api: 'https://flagsmith.example.com/api/v1/',
  identity: userId,
  fetch: scope.fetch,                       // lets Flagscope see real HTTP outcomes
  enableEvents: true,
  eventProcessorConfig: { eventsApiUrl: 'https://flagsmith.example.com/api/' },
})
```

Tested with `@flagsmith/flagsmith` **12.6.0** and self-hosted Flagsmith 2.295.2. The SDK's events API is marked `@experimental @internal` upstream; Flagscope uses only public methods and the documented `fetch` init option.

## Checks

Events pipeline on · Identity · Exposure recording (`getValue` vs `getExperimentFlag`) · Variation names · Events endpoint (Cloud default, missing `/api/`) · Event delivery (401/403 stops tracking, 404/405 drops) · Metric event names · Event buffer · Warehouse persistence (needs admin-API evidence you supply via `serverEvidence`; otherwise "not observable").

Statuses: `fail`, `warn`, `pass` (worded "no problem observed"), `unknown` ("not observable yet"). A check never passes without evidence.

## API

- `mountFlagscope(flagsmith, options)` -> `{ fetch, snapshot, reset, configure, open, close, refresh, destroy }`
- `instrument(flagsmith, options)` + `diagnose(snapshot)` from `flagscope` for headless use (tests, CI, your own UI).
- Options: `apiUrl`, `sdkVersion`, `metricEvents`, `rerun` (Recheck replays your flow), `applyFix` (lab/dev only), `serverEvidence`, `journeys`.

Privacy: header values (including `X-Environment-Key`) and bodies other than event names/identifiers are never recorded or shown.
