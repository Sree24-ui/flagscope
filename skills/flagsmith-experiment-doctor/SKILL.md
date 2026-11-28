---
name: flagsmith-experiment-doctor
description: Diagnose and repair a Flagsmith experiment that records no or wrong data, using the official Flagsmith CLI. Use when an A/B test shows zero exposures, events never reach the warehouse, variants have no name, metrics never move, or after setting up Flagsmith Experimentation in a repo. Finds silent instrumentation bugs (getValue instead of getExperimentFlag, Cloud events URL on a self-hosted server, metric event-name mismatch, unnamed variants, missing warehouse), proposes a repair plan, applies it only after explicit human approval, then verifies.
license: MIT
compatibility: Needs the Flagsmith CLI v2 (`flagsmith`, npm @flagsmith/cli) and Node 20+. Works against Flagsmith Cloud and self-hosted (Experimentation enabled). Never requires pasting a credential into chat.
metadata:
  version: "0.1.0"
  tested-with: "flagsmith-cli 2.0.0, flagsmith 2.295.2 (self-hosted), @flagsmith/flagsmith 12.6.0"
---

# Flagsmith Experiment Doctor

Goal: find why an experiment silently records nothing, fix it, and prove the fix. Four scripts do the CLI calls and the code scan; you read only their compact JSON. Do not re-run raw `flagsmith ... --json` dumps to "look around": each script already uses `--jq` to return just the fields it needs.

## Hard rules (read first)

1. **Read-only until approved.** Only `scripts/apply.mjs --execute` changes anything, and only with the user's explicit yes for the exact plan shown.
2. **Never production by default.** If `diagnose` returns `isProduction: true`, stop and tell the user. Continue only if they name that production environment in their reply; then add `--allow-production`.
3. **Never handle credentials.** If auth fails, tell the user to run `flagsmith login` (Cloud) or export `FLAGSMITH_API_KEY_<host>` (self-hosted Master API key, host written as `127_0_0_1_8000` style) in their own shell. Never ask for, echo or store a key. Legacy user tokens are rejected by the CLI; that is expected.
4. **Never claim more than was observed.** Server and code fixes are verifiable here. "Events now reach the warehouse" is only proven by running the app afterwards (see step 6). Say so.

## Workflow

Set `S=<this skill's directory>/scripts`. All commands run from the repository being diagnosed.

### 1. Locate context (no commands needed if the user gave it)
You need the Flagsmith **SDK environment key** (`--env`, public client key, visible in the app's `environmentID`) and, for self-hosted, the API base URL (`--api-url http://host:8000`). Find them in the repo's `flagsmith.init({ environmentID, api })` call. Never guess.

### 2. Diagnose (read-only)
```bash
node $S/diagnose.mjs --env <sdk-key> [--api-url <self-hosted-url>] [--project <id>]
```
Output (about 1-2 KB) has `status`:
- `auth_required` -> apply hard rule 3, stop.
- `context_required` / `context_error` -> fix the flag/URL; if Experimentation is off on a self-hosted API the hint says `EXPERIMENTATION_ENABLED=true`.
- `clean` -> report "no problem observed", list what was checked (`references/checks.md`), stop.
- `problems_found` -> continue. `findings[]` have `id`, `sev`, `msg`; `fixes[]` have `id`, `kind` (`cli` or `edit`), `risk`, `preview`; `planHash` identifies the exact plan, saved to `.flagsmith-doctor/plan.json`.

Findings with no matching fix (`fix: "manual: ..."`) need a human decision (e.g. enabling the warehouse). Describe them; do not improvise a fix.

### 3. Present the repair plan
Show the user, concisely: each finding (what, why it silently loses data) and each `fixes[].preview` with its `risk`. State which environment will be touched (`environment`) and whether it is production. End with a direct question: "Apply these N changes?" Do not proceed on silence or on partial answers; a user may approve a subset (use `--only id1,id2`).

### 4. Dry-run
```bash
node $S/apply.mjs --env <sdk-key> [--api-url ...] [--only id1,id2]
```
Default is dry-run: it re-derives the plan from the live server and repo, prints `wouldApply`, and the exact `--execute --approve <planHash>` command.

### 5. Apply (only after explicit approval)
```bash
node $S/apply.mjs --env <sdk-key> [--api-url ...] --execute --approve <planHash> [--only ...]
```
Gates enforced by the script: the approval hash must match the plan re-derived from the *current* server and repo state (anything changed since the user saw it = refused; the plan file on disk is never trusted), production block decided from the server's environment name, repo-contained non-symlink edit targets, refusal of files with uncommitted changes unless `--allow-dirty`, expected-occurrence count, CLI command allowlist, append-only audit log `.flagsmith-doctor/audit.jsonl`. Flagsmith changes go through the official CLI (`flagsmith api ... -X PUT`; see `references/cli-notes.md` for why not `feature variant update`).

### 6. Verify
```bash
node $S/verify.mjs --env <sdk-key> [--api-url ...] --plan .flagsmith-doctor/plan.json [--identity <user-id>]
```
Report `resolved` vs `unresolved`. The output's `notProven` field states what the script cannot show: run the app (or the Flagscope Doctor overlay's "Stored" stage, or a Playwright journey) and re-run `verify` afterwards; stored events appear in the warehouse event list.

### 7. Final report (keep under 12 lines)
Environment; findings fixed (ids); findings left for the human; the `planHash`; what was verified and what was not; the audit log path.

## When something is off
- Approval refused ("stale --approve") or edit refused ("expected N occurrence(s)"): state changed after the user saw the plan. Re-run `diagnose`, re-present, re-approve.
- `partial` status: report which ids failed and why; do not retry mutations without telling the user.
- Static scan found no `init()`: the SDK may be wrapped or configured elsewhere. Say so; do not fabricate code fixes.

Checks and the CLI cheatsheet: `references/checks.md`, `references/cli-notes.md`. Safety model: `references/safety.md`.
