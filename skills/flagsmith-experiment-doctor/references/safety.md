# Safety model

| Risk | Control |
|---|---|
| Agent changes something the user did not approve | `apply.mjs` is dry-run by default; `--execute` needs `--approve <planHash>`. The plan is re-derived from the live server and repo at apply time, so the hash only matches if nothing changed since the user saw it; a plan file on disk is never trusted. Subset approval via `--only`. |
| Production change | Environment names (read from the server) matching prod/production/live block `--execute`; override needs `--allow-production` and is written to the audit log. The skill text requires the user to name the environment. |
| Clobbering the user's work | Code edits are exact string replacements: refused if the target text no longer occurs the expected number of times, or if the file has uncommitted changes (`--allow-dirty` to override). Use git to review or revert. |
| Destructive CLI use | Only one Flagsmith mutation exists: `api .../mv-options/<id>/ -X PUT` (names a variant, same value and weight), enforced by an allowlist. No delete, no flag toggles, no rollout changes. String fields use `-f` (raw), so values like `@file` are never read from disk. |
| Planted tooling | The CLI is resolved from `FLAGSMITH_BIN` or PATH only, never from the working directory; the CLI receives a minimal environment (PATH/HOME/locale + `FLAGSMITH_*`). |
| Writes outside the repo | Edit targets must resolve inside the repo and not be symlinks. |
| Credential leakage | The skill never reads credentials; the CLI does. Errors are redacted before printing. Plan and audit files contain no secrets. |
| Overclaiming | `verify` returns `notProven`: warehouse persistence needs a real run. |
| Wrong environment | The plan records the environment name; the user is told which one is touched. |

Audit log: `.flagsmith-doctor/audit.jsonl`, one JSON object per applied or failed fix. Add `.flagsmith-doctor/` to `.gitignore` if you do not want to commit it.
