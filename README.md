# Flagscope

**Your Flagsmith experiment looks fine. Is it recording anything?**

Flagscope finds the silent reasons a Flagsmith experiment records no or wrong data, and shows the evidence for each. Built for the WeMakeDevs x Flagsmith *Toggle Wars* hackathon, **Track 03** (build on open-source Flagsmith) and **Track 04** (Flagsmith Agent Skills).

![Doctor on a broken setup](docs/img/doctor-broken.png)

| Part | What it is |
|---|---|
| **Experiment Doctor** (`packages/flagscope`) | An in-page overlay for the Flagsmith JS SDK (Flags, Experiments, Events, Doctor, Journeys tabs). Nine checks, each backed by an observed SDK call, a real HTTP response, a flag the SDK returned, or admin-API data you supply. |
| **Journey Lab** (`apps/demo-shop/journeys`) | Playwright runs 5 scripted personas against each variation in Chromium: pass/fail, screenshots, traces, reproduce commands. Pre-launch QA only. |
| **Agent Skill** (`skills/flagsmith-experiment-doctor`) | A diagnose, plan, human-approval, apply, verify workflow for coding agents, built on the official Flagsmith CLI. |
| **Local lab** (`infra`) | Postgres + `flagsmith/flagsmith:2.295.2` in Docker, Experimentation on, events in the Flagsmith-database warehouse. About 400 MB RAM. |

## Try it

**Prerequisites:** Docker with Compose v2 (about 2 GB for its VM), Node 20.11+, free ports 8000 and 5173, and a Chromium for Playwright (`npx playwright install chromium`).

```bash
git clone https://github.com/Sree24-ui/flagscope && cd flagscope
npm install
npm run lab:up      # starts self-hosted Flagsmith, waits until healthy, seeds it. Credentials go to ~/.config/flagscope (outside the repo)
npm run demo        # builds and serves the lab shop at http://127.0.0.1:5173. Keep it running and open a SECOND terminal for the rest
```

Open the shop, click the pay button (overlay on the right). The Doctor reports five real failures. The "Simulate fix" buttons change the lab app's settings (and, for the variant name, the lab Flagsmith) and replay the flow until everything reads "no problem observed".

```bash
npm run journeys    # Playwright matrix; add --forced for locally forced variants. Results show in the Journeys tab
npm test            # package unit tests + integration tests against the lab (fails loudly if the lab is down)
npm run test:skill  # skill tests through the official CLI, against the lab
npm run report      # regenerates docs/SAMPLE-REPORT.md from a real run
npm run lab:reset   # remove the lab containers, its data and ~/.config/flagscope
```

## Use it in your own app

Not published to npm yet. Build a tarball and install it:

```bash
npm run build -w flagscope && npm pack -w flagscope        # creates flagscope-0.1.0.tgz
npm i -D ../flagscope/flagscope-0.1.0.tgz                  # in your app (peer: @flagsmith/flagsmith >=12.6 <13)
```

Development only. Import it behind a dev check so it never ships:

```ts
import flagsmith from '@flagsmith/flagsmith'
const scope = import.meta.env.DEV
  ? (await import('flagscope')).mountFlagscope(flagsmith, { apiUrl: 'https://flagsmith.example.com/api/v1/', metricEvents: ['purchase_completed'] })
  : undefined
await flagsmith.init({
  environmentID: '<sdk key>', api: 'https://flagsmith.example.com/api/v1/', identity: userId,
  fetch: scope?.fetch,                 // REQUIRED for HTTP checks: without it they all read "not observable"
  enableEvents: true, eventProcessorConfig: { eventsApiUrl: 'https://flagsmith.example.com/api/' },
})
```

More in [packages/flagscope/README.md](packages/flagscope/README.md).

## What is real and what is not

- **Real:** the Flagsmith server, the SDK, every HTTP response and SDK call the Doctor reports, the warehouse contents, the Playwright runs, the CLI calls.
- **Lab, labelled:** the shop's misconfigurations and two **planted** UI defects (phone-only overlap and an icon-only button on `one_click`) exist so there is something to find. "Simulate fix" buttons are lab toggles, not code changes. Traffic is synthetic: no conversion result is claimed anywhere, and journeys send no events by default.
- **Limits:** "no problem observed" is not proof that data was stored. Stored is judged only from admin evidence you supply, by event name and recency, not per event. The SDK's events API is `@experimental @internal` upstream, tested with `@flagsmith/flagsmith` 12.6.0 and Flagsmith 2.295.2 only. Flagsmith Cloud is untested. Details: [docs/VERIFIED.md](docs/VERIFIED.md).

## Findings worth sharing upstream

1. A multivariate option with no `key` is served with `variant: null`; exposures are stored under an empty value.
2. `PATCH .../mv-options/<id>/` returns HTTP 500 on 2.295.2, so `flagsmith feature variant update --key` fails; `PUT` works.
3. `flagsmith auth status` does not validate the key against the server, and the CLI can print `Error:` and still exit 0.
4. In Node the SDK's default HTTP layer needs `XMLHttpRequest`; pass `fetch`.
5. A failed events flush against an unreachable host can end a Node process silently (unref'd back-off timer).

## Docs

[Architecture](docs/ARCHITECTURE.md) · [Verified facts](docs/VERIFIED.md) · [Troubleshooting](docs/TROUBLESHOOTING.md) · [Sample report](docs/SAMPLE-REPORT.md) · [QA report](docs/qa/QA-REPORT.md) · [Skill](skills/flagsmith-experiment-doctor/README.md) · [Package](packages/flagscope/README.md)

Demo video: not stored in the repo; the link is on the hackathon submission. It is recorded from a live run: `npm run journeys && npm run media` (lab and shop running) drives the real Flagsmith dashboard, shop, overlay and skill, asserts every spoken claim against the UI first, and writes `docs/media/flagscope-demo.mp4`. Narration is synthetic: [Kokoro](https://github.com/thewh1teagle/kokoro-onnx) run locally if `apps/demo-shop/media/models/` holds its model, otherwise macOS `say`.

## Security notes

Lab credentials live outside the repo (`~/.config/flagscope/lab.json`, mode 600). The lab server is dev-only: it answers `127.0.0.1`/`localhost` only, requires a same-origin custom header for POSTs, and applies fixed fixes. The overlay never records headers or query strings. The skill's safety model: [references/safety.md](skills/flagsmith-experiment-doctor/references/safety.md). Manual review: [docs/qa/SECURITY-REVIEW.md](docs/qa/SECURITY-REVIEW.md).

MIT licensed.
