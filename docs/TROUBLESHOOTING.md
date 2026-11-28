# Troubleshooting

Entries were checked against Flagsmith 2.295.2 and `@flagsmith/flagsmith` 12.6.0 (see [VERIFIED.md](VERIFIED.md) for which are automated tests and which were observed by hand).

| Symptom | Cause | Fix |
|---|---|---|
| Experiment shows no exposures; flag works | `getValue()` / `hasFeature()` never record `$flag_exposure` | Use `getExperimentFlag(name)` (Doctor: *Exposure recording*) |
| Events requests return **405** | `eventsApiUrl` missing the `/api/` suffix (SDK appends `v1/events`) | `eventProcessorConfig.eventsApiUrl: 'https://your-flagsmith/api/'` |
| Events go to `events.api.flagsmith.com` with a self-hosted key | Default events URL is Flagsmith Cloud | Set `eventsApiUrl`; a 401/403 there makes the SDK **silently stop tracking** until reload |
| Exposures stored under an empty variant | Multivariate option has no `key`; `variant` is `null` | Set the option key (UI, or `PUT .../mv-options/<id>/`) |
| `eventProcessorConfig requires enableEvents: true` at init | Config given without the switch | Add `enableEvents: true` |
| `trackEvent('$x')` throws | `$` names are reserved | Use a plain event name |
| Metric stays at zero | `trackEvent` name differs from the metric's event name (case-sensitive) | Doctor: *Metric event names* suggests the near match |
| Node: `XMLHttpRequest is not defined` at init | SDK's default HTTP layer needs XHR | Pass `fetch: globalThis.fetch` |
| Node script exits silently after a failed flush | SDK back-off timer is `unref`'d | Keep the process alive until `flushEvents()` settles, or call `await flagsmith.close(ms)` |
| `PATCH .../mv-options/<id>/` returns 500; `flagsmith feature variant update --key` fails | Upstream bug on 2.295.2 (`KeyError: 'feature'`) | Use `PUT` with the full option (`flagsmith api ... -X PUT`), as the skill does |
| `POST /projects/` returns 403 for a second project in the same org | Not confirmed; likely the free-plan project limit (`MAX_PROJECTS_IN_FREE_PLAN=5` did not lift it) | Use one project per org in the lab |
| CLI: "`FLAGSMITH_API_KEY` is set, but ignored" | Credentials are host-scoped away from Cloud | `FLAGSMITH_API_KEY_127_0_0_1_8000` style variable |
| CLI: "legacy user authtoken, which is not supported" | The CLI wants a Master API key | Create one under Organisation -> API keys |
| Docker Desktop heavy on an 8 GB Mac | VM defaults | Cap it (`MemoryMiB: 2048`); the whole stack used ~400 MB |
| `npm run demo` says no lab credentials / Flagsmith unreachable | The lab is not running | `npm run lab:up` |
| `lab:up` says stored credentials do not match | Database was reset but `~/.config/flagscope` survived | `npm run lab:reset` then `npm run lab:up` |
| `npm run journeys` says the shop is not running | `npm run demo` is not running | Start it in another terminal |
