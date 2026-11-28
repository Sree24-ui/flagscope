# Architecture

```mermaid
flowchart LR
  subgraph Browser["Your app (browser)"]
    APP["App code"] -->|getExperimentFlag / trackEvent| SDK["@flagsmith/flagsmith 12.6.0"]
    SDK -->|"init({ fetch: flagscope.fetch })"| FS["Flagscope\ninstrument + Doctor + Shadow-DOM overlay"]
    FS -. "records HTTP outcomes, SDK calls\n(origin and path only: no headers, query strings or keys)" .-> FS
  end
  SDK -->|"GET /api/v1/identities/"| API["Self-hosted Flagsmith API\n(Docker: Postgres + flagsmith/flagsmith)"]
  SDK -->|"POST /api/v1/events"| API
  API --> WH[("Flagsmith-database warehouse\n(Postgres)")]
  SRV["Lab server (dev only)\nholds admin credentials"] -->|"admin API: warehouse events, metrics"| API
  FS -->|"server evidence (optional)"| SRV
  PW["Playwright Journey Lab\n5 personas x variants"] -->|drives| APP
  PW -->|"report.json + screenshots + traces"| FS
  AG["Coding agent + Agent Skill\nflagsmith-experiment-doctor"] -->|"official Flagsmith CLI (--json --jq)"| API
  AG -->|"approved edits"| REPO["Your repository"]
```

## Pieces

| Path | What it is |
|---|---|
| `packages/flagscope` | The reusable package. `instrument()` wraps the SDK instance's public methods and the SDK's `fetch` option; `diagnose()` is a set of pure functions over a `Snapshot`; `mountFlagscope()` adds the Shadow-DOM overlay (Flags, Experiments, Events, Doctor, Journeys). |
| `apps/demo-shop` | A lab checkout page with deliberately misconfigured Flagsmith settings, a dev-only server that applies the same fixes a developer would, and `journeys/` (Playwright). |
| `skills/flagsmith-experiment-doctor` | Track 04 Agent Skill using the official Flagsmith CLI. |
| `infra` | `docker-compose.yml` (Postgres + Flagsmith 2.295.2) and an idempotent `bootstrap.mjs`. |
| `docs/VERIFIED.md` | Everything we confirmed by running it, including upstream quirks. |

## Design decisions

- **Evidence first.** A finding is only created from an observed HTTP response, an observed SDK call, a flag the SDK actually returned, or admin-API data. Without evidence a check is "not observable", never "pass". "Pass" is worded "no problem observed".
- **Observation without hooks into SDK internals.** The SDK's events API is `@experimental @internal`; we only use its public methods and the documented `fetch` init option. We do not parse SDK log text by default (optional `tapConsole`).
- **No secrets in the browser.** Flagscope never reads the environment key's headers or any admin credential. Warehouse evidence comes from a server you control (the lab server here) via `serverEvidence`.
- **Synthetic traffic is always labelled.** Journeys read `data-assignment` from the page: `natural` (Flagsmith's own bucketing of a real identity, chosen at lab start) or `forced` (`--forced`: a local override, not a Flagsmith evaluation, no events sent). Journeys send no events unless `--send-events`. Reports state they are pre-launch QA, not conversion evidence.
- **Planted defects are declared.** The lab shop contains two defects on purpose (phone-only overlap on `one_click`, icon-only button without a name) so the Journey Lab has something variant-specific to find. They are labelled in the code and README.
