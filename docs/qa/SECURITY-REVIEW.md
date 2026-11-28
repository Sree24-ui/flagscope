# Security review (final)

**Automated reviews:** the `security-guidance` reviewer ran on earlier commits and its findings were fixed (DOM XSS, lab-server CSRF/DNS-rebinding, CLI lookup from the working directory, forgeable approval hash, `-F @file` argument injection, symlinked writes, jq built from data, fail-open production gate, truncate-before-check on hardlinks). The review of the latest QA commit returned HTTP 429 and **did not complete: that is not a pass**. This document is the manual final review; the reviewer will run again on push.

**Method:** manual read of every changed script/server/compose file, plus executed attack tests (below), `npm audit`, and a secret scan of the working tree and full git history for the actual lab credentials (values compared, never printed).

| Area | Result | Evidence |
|---|---|---|
| Dependencies | 0 known vulnerabilities (3 dev-only advisories in vitest 3 fixed by upgrading to 5.1.2) | `npm audit` |
| Secrets | None in tracked files or history; lab credentials live in `~/.config/flagscope` (mode 600) | secret scan (value comparison) |
| Lab server (dev only) | Host allowlist (DNS rebinding) 403; POST needs same-origin + `X-Lab` (CSRF) 403; `GET //` 400 and process stays up; `/lab/fix/constructor` 404; directory URL 404; traversal 404; CSP + nosniff + no-store; generic 500s | executed probes |
| Flagsmith container | `DJANGO_ALLOWED_HOSTS=127.0.0.1,localhost` (unknown Host answers 400); port bound to 127.0.0.1; Postgres not published. Signup stays open (needed by `bootstrap.mjs`): do not expose the lab beyond localhost | executed probe |
| Overlay | All interpolated values escaped; screenshot URLs restricted to same-origin paths; no headers, query strings or credentials recorded; error/log text scrubbed | fuzz + instrument tests, code review |
| Skill | Allowlisted single mutation; approval bound to live state + fix ids; `--confirm-tty` human gate; production and unknown-environment-list fail closed; git-tracked + clean + non-symlink + valid-UTF-8 edit targets; atomic writes; symlink/hardlink/ownership checks; CLI only from `FLAGSMITH_BIN`/PATH with a minimal environment; redaction incl. literal key values | 27 end-to-end tests incl. attack cases |

**Remaining risks (honest):** (1) the approval hash cannot authenticate a human to a script an agent controls; `--confirm-tty` is the real gate and is opt-in. (2) The audit log is hash-chained but not tamper-proof and lives inside the repo. (3) The static code scan is textual; the edits are proposals to review in the diff. (4) `@flagsmith/flagsmith`'s events API is experimental upstream. (5) The Flagscope overlay is a development tool and must not ship to production; the README shows a dev-only import. (6) No penetration test beyond the above; Flagsmith Cloud untested.
