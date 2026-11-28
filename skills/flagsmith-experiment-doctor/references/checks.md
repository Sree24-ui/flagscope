# Checks performed by `diagnose.mjs`

Every check is observable fact (CLI response or source text), never a guess. A check that cannot be evaluated is reported as not evaluated, not as passing.

| id prefix | Source | Fails when | Auto-fix |
|---|---|---|---|
| `warehouse` | `flagsmith api .../warehouse-connections/` | no connection, or status is not `connected` | no (human enables the Flagsmith database warehouse) |
| `variant-key` | `flagsmith feature variant list <flag>` for each experiment flag | a multivariate option has no `key`; the SDK serves `variant: null` and exposures are stored with an empty value | yes: `flagsmith api ... -X PUT` with the same value and weight |
| `events-disabled` | static scan of `.init({ environmentID })` | experiment exists but `enableEvents: true` is absent | no (insert point is ambiguous) |
| `events-url` | static scan + CLI API URL | self-hosted server but `eventsApiUrl` is missing (SDK defaults to Flagsmith Cloud), points at Cloud, or lacks the `/api/` suffix | yes (literal URL or `enableEvents: true` anchor) |
| `getvalue` | static scan | `X.getValue('<experiment flag>')`: reads the flag but never records `$flag_exposure` | yes -> `X.getExperimentFlag('<flag>')?.value` |
| `event-name` | static scan vs `flagsmith api .../experiment-metrics/` | `trackEvent('<name>')` matches no metric event name; offers the near match | yes when a near match exists |
| `no-init-found` | static scan | experiments exist but no `init()` with `environmentID` was found | no (warning) |
| `metric-no-data` | warehouse events list | metric events with nothing stored yet | info only |

Not checked here (use the Flagscope overlay in the running app): browser network outcomes (401/403 on the events endpoint, CORS), identity at call time, flush timing.

Limits: the scan is regex-based on JS/TS/Vue/Svelte; dynamic flag names and wrapped SDK calls are not detected. It supports `@flagsmith/flagsmith` >= 12.4 (experimentation APIs are marked experimental by the SDK).
