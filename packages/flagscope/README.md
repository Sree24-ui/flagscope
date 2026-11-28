# flagscope

In-app devtools and **Experiment Doctor** for the Flagsmith JS SDK. It watches what your page's SDK really did (calls and HTTP responses) and tells you, with evidence, why an experiment is silently recording nothing.

```ts
import flagsmith from '@flagsmith/flagsmith'
import { mountFlagscope } from 'flagscope'   // not on npm yet: see the root README for the tarball install

const scope = mountFlagscope(flagsmith, { apiUrl: 'https://flagsmith.example.com/api/v1/', metricEvents: ['purchase_completed'] })
await flagsmith.init({
  environmentID: '<sdk key>', api: 'https://flagsmith.example.com/api/v1/', identity: userId,
  fetch: scope.fetch,   // without this, every HTTP-based check reads "not observable"
  enableEvents: true,
  eventProcessorConfig: { eventsApiUrl: 'https://flagsmith.example.com/api/' },
})
```

**Development tool.** It wraps SDK methods and fetch and shows an overlay; import it only behind a dev check (see the root README). Calling `mountFlagscope` again for the same SDK instance replaces the overlay; there is one overlay per page. In SSR (no `document`) the overlay is skipped.

Tested with `@flagsmith/flagsmith` **12.6.0** and self-hosted Flagsmith 2.295.2. The SDK's events API is marked `@experimental @internal` upstream; Flagscope uses only public methods and the documented `fetch` init option.

## Checks

Events pipeline on · Identity · Exposure recording (`getValue` vs `getExperimentFlag`) · Variation names · Events endpoint (Cloud default, missing `/api/`) · Event delivery (401/403 stops tracking, 404/405 drops) · Metric event names · Event buffer · Warehouse persistence (needs admin-API evidence you supply via `serverEvidence`; otherwise "not observable").

Statuses: `fail`, `warn`, `pass` (worded "no problem observed"), `unknown` ("not observable yet"). A check never passes without evidence.

## API

`mountFlagscope(flagsmith, options)` returns `{ fetch, snapshot, reset, configure, open, close, refresh, destroy }`. `instrument(flagsmith, options)` + `diagnose(snapshot)` work headlessly (tests, CI, your own UI).

| Option | Default | Meaning |
|---|---|---|
| `apiUrl` | inferred from the first flags request | Your flags API base URL; needed for the events-endpoint check |
| `metricEvents` | none | Event names your metrics expect; enables the metric-name check |
| `flushIntervalMs` | 10000 | Your `eventProcessorConfig.flushInterval`, for the buffer check |
| `sdkVersion` | none | Shown in the header |
| `limit` | 300 | Max records per list (older ones are dropped and counted) |
| `tapConsole` | false | Also read SDK log lines (brittle) |
| `fetch` | `globalThis.fetch` | The fetch to wrap |
| `startOpen` | false | Open the panel on mount |
| `rerun` | none | Enables **Recheck**: re-exercise your flow after Flagscope forgot what it saw. Without it the button is a harmless **Refresh** |
| `serverEvidence` | none | Async function returning `{ warehouseConnected, storedEventNames, metricEvents, lastEventAt }` from YOUR server (admin API). Without it, Stored is "not observable" |
| `journeys` | none | Async function returning a Playwright journey report; adds the Journeys tab |
| `applyFix` | none | Lab/dev only: buttons that run a function you supply. Label them honestly |

## Checks

Events pipeline on, Identity, Exposure recording (`getValue` vs `getExperimentFlag`, scoped to the current identity), Variation names, Events endpoint (Cloud default, missing `/api/`), Event delivery (mirrors the SDK 12.6.0 retry/drop rules, judged on the latest request), Metric event names, Event buffer, Warehouse persistence. Statuses: `fail`, `warn`, `pass` (worded "no problem observed"), `unknown` ("not observable yet"). A check never passes without evidence.

## Privacy

Recorded per HTTP call: method, origin + path (no query string, fragment or credentials), status, timing, error name/message (scrubbed). Per events request: event names, feature names, identifiers, and the value only for `$flag_exposure` (the variant name). Header values, other event values and request bodies are never stored.
