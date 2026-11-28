# flagsmith-experiment-doctor (Agent Skill, Track 04)

An [Agent Skill](https://agentskills.io) that takes a coding agent through a whole Flagsmith job: **find why an experiment silently records nothing, propose a repair plan, apply it only after explicit human approval, and verify**. All Flagsmith access goes through the official Flagsmith CLI (`flagsmith`, v2).

- Entry point: [`SKILL.md`](SKILL.md) (71 lines, passes `node scripts/validate-skill.mjs`)
- Scripts (no dependencies, Node 20+): `diagnose.mjs` (read-only) -> `apply.mjs` (the only mutating script, approval-gated) -> `verify.mjs` (read-only)
- References loaded on demand: [`checks.md`](references/checks.md), [`cli-notes.md`](references/cli-notes.md), [`safety.md`](references/safety.md)

## What it finds (verified against a real self-hosted Flagsmith 2.295.2)

| Silent failure | Detected from | Fixed by |
|---|---|---|
| Experiment variant has no name -> exposures stored with an empty value | `flagsmith feature variant list` | `flagsmith api ... -X PUT` (same value and weight) |
| `getValue()` on an experiment flag -> no `$flag_exposure` ever sent | static scan + experiments via `flagsmith api` | code edit -> `getExperimentFlag(...)?.value` |
| Self-hosted server but SDK events default to Flagsmith Cloud / wrong path | static scan + CLI API URL | code edit of `eventsApiUrl` |
| `trackEvent('purchase_complete')` vs metric `purchase_completed` | static scan vs `experiment-metrics` | code edit to the near match |
| No connected warehouse | `warehouse-connections` | reported (human decision) |

## CLI usage

Every Flagsmith read uses `--jq` so only needed fields enter the context: `api .../experiments/ --jq '[...{id,name,status,flag}]'`, `feature variant list <flag> --jq '[.[]|{id,value,weight,key}]'`, `evaluate --identity <id> --json` (filtered in code). Authentication is left to the CLI (`flagsmith login`, or a host-scoped Master API key for self-hosted); the skill never sees a key.

Finding made while building it: `flagsmith feature variant update --key` sends `PATCH`, which returns HTTP 500 on Flagsmith 2.295.2 (upstream bug). The skill uses the same CLI's `api` command with `PUT` instead (see `references/cli-notes.md`).

## Token efficiency (measured, `node tests/bench/measure-tokens.mjs`)

Local project with 41 flags, one running experiment, a 4-problem fixture app. Counts are **estimates (characters / 4)**; no tokenizer was available.

| | chars | ~tokens |
|---|---:|---:|
| A. Exploratory raw-CLI baseline (`flag list`, `feature list`, `feature get`, variant list, raw experiments / metrics / warehouse, read the source file) | 26,258 | 6,565 |
| B. This skill: `diagnose` + dry-run plan | 3,121 | 781 |
| Reduction | 88% | |

The baseline is an illustrative *minimum* exploration (an agent may read more); the skill's cost stays flat as the number of flags grows because `--jq` and the scripts trim the output.

## Safety (details in `references/safety.md`)

Dry-run by default; `--execute` needs `--approve <planHash>` where the hash is re-derived from the *live* server and repo at apply time, so a changed state or edited plan file cannot ride on an old approval. Production environments (decided from the server's environment name) are refused unless the user names them and `--allow-production` is passed. Edits are exact string replacements inside the repo, refused for symlinks and files with uncommitted changes. The only Flagsmith mutation is naming a variant, enforced by an argv allowlist; string fields use `-f` so values like `@file` are never read from disk. The CLI is resolved from `FLAGSMITH_BIN`/`PATH` only and receives a minimal environment.

## Tests

`npm run lab:up` at the repo root (self-hosted Flagsmith in Docker + seed), then `node --test tests/` here: 11 tests on the real lab through the official CLI, covering diagnosis, dry-run, approval gates, plan-file tampering, production refusal, dirty-file protection, planted-binary and symlink defences, bad-credential handling without leakage, the approved fix, and verification.

## Limits (honest)

- The static scan is regex based (JS/TS/Vue/Svelte). Dynamic flag names and wrapped SDK calls are not seen.
- `verify` proves server and code state; it cannot prove events reach the warehouse. It says so (`notProven`) and points to a real run.
- Experimentation endpoints and the SDK's events APIs are beta/experimental upstream; tested with CLI 2.0.0, Flagsmith 2.295.2, `@flagsmith/flagsmith` 12.6.0.
