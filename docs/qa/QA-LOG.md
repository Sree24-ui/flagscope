# QA work log

Baseline: branch `main`, commit `b318943` (local = origin/main). Started Sat 28 Nov 13:11 IST.
Note: the task brief says branch feat/p0-foundation; that branch was renamed to main when the repo was published.
Machine: M1 8 GB, swap ~10.8/12 GB used at start; browser runs are sequential.

## Entries
- 13:11 Baseline recorded; independent read-only audit workflow launched (6 areas).
- 13:12 npm audit: 3 dev-only advisories (vitest/tinypool). Upgraded vitest 3 -> 5.1.2: 0 vulnerabilities, 16/16 package tests still pass.
- 13:14 Hostile tests written: Doctor fuzz (3000 seeded snapshots), instrument tests, fault injection proxy (400/401/403/404/405/429/500/503, hang, drop, malformed JSON, large batch). Bugs found+fixed: diagnose() threw on malformed host input (P1), undefined/NaN leaks in messages (P2), snapshot() threw when getAllFlags threw (P1), second instrument() gave a blind observer (P2), HTTP 400 rendered as 'unknown/in flight' (P1).
- 13:30 Audit workflow done (126 raw -> 81 ranked, 0 P0). Fixed so far: Doctor taxonomy/identity/apiUrl/warehouse/aggregation/privacy (instrument+doctor rewrite, 23 new regression tests); skill scripts rewritten (approval bound to fix subset, intent-first audit with hash chain, offsets+file hashes, strict UTF-8/atomic writes, symlink-safe walk, pagination, incomplete status, cli_missing, --confirm-tty); infra (health-gated lab:up, master key, lab:reset, guarded server start); journeys (forced vs natural from the page, no events by default, non-destructive --only).
- 13:46 Overlay redesigned (unslop pass) + rewritten for focus/ARIA/keyboard/error states. Browser QA harness apps/demo-shop/qa/overlay.qa.mjs: 17/38 -> 38/38 (axe-core clean on all 5 tabs). Package tests 68 pass; skill tests 27 pass. Screens captured in docs/qa/screens (not yet reviewed). NOT DONE: impeccable pass, perf measurements, clean-install run, docs/README refresh, final video, final QA report.
- 22:17 IST Release gates complete: typecheck+build pass; clean-install pass; 15 screenshots + video frames reviewed (7 visual defects fixed); Impeccable audit (detector clean, contrast >= 5.46:1); perf measured; docs corrected; full re-run: unit 45, integration 23, skill 27, overlay QA 38/38, journeys 8/10 (2 planted), npm audit 0; secret scan clean. Reports: QA-REPORT.md, SECURITY-REVIEW.md, UX-AUDIT.md, PERF.md.
