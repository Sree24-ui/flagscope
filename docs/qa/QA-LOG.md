# QA work log

Baseline: branch `main`, commit `b318943` (local = origin/main). Started Sat 28 Nov 13:11 IST.
Note: the task brief says branch feat/p0-foundation; that branch was renamed to main when the repo was published.
Machine: M1 8 GB, swap ~10.8/12 GB used at start; browser runs are sequential.

## Entries
- 13:11 Baseline recorded; independent read-only audit workflow launched (6 areas).
- 13:12 npm audit: 3 dev-only advisories (vitest/tinypool). Upgraded vitest 3 -> 5.1.2: 0 vulnerabilities, 16/16 package tests still pass.
