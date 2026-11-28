# Flagscope

**Your Flagsmith experiment looks fine. Is it recording anything?**

Flagscope finds the silent reasons an experiment records no or wrong data, shows the evidence, and (in the lab) fixes and re-checks them. It was built for the WeMakeDevs x Flagsmith *Toggle Wars* hackathon, **Track 03 (build on open-source Flagsmith)** and **Track 04 (Flagsmith Agent Skills)**.

![Doctor on a broken setup](docs/img/doctor-broken.png)

| | |
|---|---|
| **Experiment Doctor** (`packages/flagscope`) | A Shadow-DOM overlay for the Flagsmith JS SDK with Flags, Experiments, Events, Doctor and Journeys tabs. Nine checks, each backed by an observed SDK call, a real HTTP response, a flag the SDK returned, or admin-API data. |
| **Synthetic Journey Lab** (`apps/demo-shop/journeys`) | Playwright runs 5 personas (first-time, returning, impatient, mobile, keyboard/screen-reader) against each variation in real Chromium; deterministic pass/fail, screenshots, traces, reproduce commands. Pre-launch QA only. |
| **Agent Skill** (`skills/flagsmith-experiment-doctor`) | A complete diagnose -> plan -> **human approval** -> apply -> verify workflow for coding agents, built on the official Flagsmith CLI with `--json`/`--jq`. About 88% fewer tokens than raw exploration (estimate). |
| **Self-hosted Flagsmith** (`infra`) | Postgres + `flagsmith/flagsmith:2.295.2` in Docker, ~400 MB RAM, Experimentation enabled, events stored in the Flagsmith-database warehouse. |

## The 3 minute tour

Needs Docker, Node 20+ and a Chromium (`npx playwright install chromium`).

```bash
git clone https://github.com/Sree24-ui/flagscope && cd flagscope && npm install
npm run lab:up        # self-hosted Flagsmith + seed (credentials go to ~/.config/flagscope, not the repo)
npm run demo          # builds and serves the lab shop at http://127.0.0.1:5173
```

Open the shop, click the pay button (the overlay is on the right). The Doctor reports five real failures; **Apply fix** buttons make real changes and replay the flow until everything reads "no problem observed", including the warehouse stage. Then:

```bash
npm run journeys      # Playwright journey matrix -> Journeys tab
npm test              # unit + real-Flagsmith integration tests (package)
npm run test:skill    # skill end-to-end tests through the official CLI
npm run report        # regenerates docs/SAMPLE-REPORT.md from a real run
```

## What is real and what is not

- **Real:** the Flagsmith server, the SDK, every HTTP response and SDK call the Doctor reports, the warehouse contents, the Playwright browser runs, the CLI calls.
- **Lab, labelled:** the shop's misconfigurations (`getValue`, missing `/api/`, event name `purchase_complete`, unnamed variant) and two **planted** UI defects (phone-only overlap and an icon-only button on `one_click`) exist so there is something to find. Traffic is synthetic, so no conversion result is claimed anywhere.
- **Honest limits:** "no problem observed" is not proof that data was stored; warehouse persistence is only judged from admin evidence and is name-level. The SDK events API is experimental upstream. Self-hosted "Flagsmith database" storage is "for evaluation only" per Flagsmith's docs. See [docs/VERIFIED.md](docs/VERIFIED.md).

## How Flagsmith is used

Self-hosted Flagsmith with Experimentation enabled; SDK 12.6.0 events pipeline (`enableEvents`, `eventProcessorConfig.eventsApiUrl`, `getExperimentFlag`, `trackEvent`, `flushEvents`, the `fetch` init option); the experiments, metrics and warehouse admin APIs; and the official Flagsmith CLI (`api`, `feature variant list`, `evaluate`, `auth status`) in the skill.

## Findings worth sharing upstream (all reproduced)

1. A multivariate option with no `key` is served with `variant: null`; exposures are stored under an empty value.
2. `PATCH .../mv-options/<id>/` returns HTTP 500 on 2.295.2, so `flagsmith feature variant update --key` fails; `PUT` works.
3. `flagsmith auth status` does not validate the key against the server; the CLI can print `Error:` and still exit 0.
4. In Node the SDK's default HTTP layer needs `XMLHttpRequest`; pass `fetch`.
5. A failed events flush against an unreachable host can end a Node process silently (unref'd back-off timer).

Details and exact commands: [docs/VERIFIED.md](docs/VERIFIED.md), [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md).

## Docs

[Architecture](docs/ARCHITECTURE.md) · [Verified facts](docs/VERIFIED.md) · [Troubleshooting](docs/TROUBLESHOOTING.md) · [Sample report](docs/SAMPLE-REPORT.md) · [Skill README](skills/flagsmith-experiment-doctor/README.md) · [Package README](packages/flagscope/README.md) · design reference: [reference/design-demo.html](reference/design-demo.html) (mock data, kept as the visual spec)

Demo video: `docs/media/flagscope-demo.webm` (captioned screen recording of a real run, ~2 min).

## Security notes

Lab credentials live outside the repo (`~/.config/flagscope/lab.json`, mode 600). The lab server holds the admin token and is dev-only: it answers only `127.0.0.1`/`localhost`, requires a same-origin custom header for POSTs, and applies only fixed fixes. The Flagscope overlay never records header values. The skill's safety model is in [references/safety.md](skills/flagsmith-experiment-doctor/references/safety.md).

MIT licensed.
