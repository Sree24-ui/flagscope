# flagsmith-experiment-doctor (Agent Skill, Track 04)

An [Agent Skill](https://agentskills.io) that takes a coding agent through a whole Flagsmith job: **find why an experiment silently records nothing, propose a repair plan, apply it only after explicit human approval, and verify**. All Flagsmith access goes through the official Flagsmith CLI (`flagsmith`, v2).

- Entry point: [`SKILL.md`](SKILL.md) (passes `node scripts/validate-skill.mjs`)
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

## Token cost (measured characters, estimated tokens)

`node tests/bench/measure-tokens.mjs` counts the characters an agent would read in one scenario: find and plan the fix for a 4-problem fixture app. **Characters are measured; tokens are estimated as characters / 4** (no tokenizer offline, real counts differ by model).

| Project | A. raw CLI exploration (8 commands/reads) | B. this skill (SKILL.md + diagnose + dry-run + verify) | B vs A |
|---|---:|---:|---|
| 1 flag | 2,848 chars (~712 tok) | 10,803 chars (~2,701 tok) | **B is larger**: about 3.8x |
| 41 flags | 26,300 chars (~6,575 tok) | 10,803 chars (~2,701 tok) | B is 59% smaller (82% smaller without the one-time SKILL.md load) |

A grows with the number of flags (about 590 chars per flag); B does not. Break-even is about 15 flags, or about 4 flags if SKILL.md is already loaded. A is a defined illustrative baseline, not what every agent does; the 40 extra flags are synthetic. The skill's value on small projects is the safety workflow, not token savings.

### Measured agent run (real tokens)

**Agent:** Claude Code 2.1.332 (headless, `claude -p`). **Model:** `claude-sonnet-5-5`. On 2026-11-29 it was given the 4-problem fixture against the lab, with the prompt "diagnose, show the repair plan and the dry-run, do not apply". It found all 4 problems, ran the dry-run and stopped at the approval hash. Afterwards the fixture's `src/` was unchanged.

| Turns | Time | Input (uncached) | Cache write | Cache read | Output | Cost (list) |
|---:|---:|---:|---:|---:|---:|---:|
| 7 | 30 s | 14 | 34,371 | 159,652 | 1,977 | $0.17 |

That is 194,037 input tokens processed, most of them re-read from cache on each turn, plus 1,977 output tokens. The total includes Claude Code's own system prompt and tool definitions, not just the skill. One `node` command was blocked by the run's permission allowlist and the agent re-ran it in another form. Raw usage and the agent's full answer (keys redacted): [`tests/bench/agent-run.json`](tests/bench/agent-run.json). Reproduce with `node tests/bench/agent-run.mjs` (needs the lab and a signed-in `claude` CLI).

## Safety (details in `references/safety.md`)

Dry-run by default; `--execute` needs `--approve <approvalHash>`, re-derived from the *live* server and repo and bound to the exact fix ids, so a changed state, an edited plan file or a different subset cannot ride on an old approval. A hash cannot authenticate a human to a script an agent controls; for a real gate add `--confirm-tty` (asks on `/dev/tty`; run it yourself). Because the one Flagsmith mutation (naming a variant) is project-wide, a production environment anywhere in the project, or an unreadable environment list, blocks it unless the user names it and `--allow-production` is passed. Edits are exact string replacements inside the repo, refused for symlinks and files with uncommitted changes. The only Flagsmith mutation is naming a variant, enforced by an argv allowlist; string fields use `-f` so values like `@file` are never read from disk. The CLI is resolved from `FLAGSMITH_BIN`/`PATH` only and receives a minimal environment.

## Tests

`npm run lab:up` at the repo root (self-hosted Flagsmith in Docker + seed + Master API key), then `node --test tests/` here. The tests run through the official CLI against the real lab and cover: diagnosis, dry-run, subset-bound approval, plan-file tampering, production and unknown-environment-list refusal, git fail-closed behaviour, planted-binary, symlink, hardlink and non-UTF-8 defences, hostile source shapes, missing CLI, bad credentials without leakage, the approved fix, and verification.

## Limits (honest)

- The static scan is regex based (JS/TS/Vue/Svelte). Dynamic flag names and wrapped SDK calls are not seen.
- `verify` proves server and code state; it cannot prove events reach the warehouse. It says so (`notProven`) and points to a real run.
- Experimentation endpoints and the SDK's events APIs are beta/experimental upstream; tested with CLI 2.0.0, Flagsmith 2.295.2, `@flagsmith/flagsmith` 12.6.0.
