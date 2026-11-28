# Performance (measured)

Measured by `node apps/demo-shop/qa/perf.mjs` in Chromium via CDP, 5 fresh browser contexts, medians. Machine: M1 MacBook Air, 8 GB, swap heavily used, so treat numbers as **relative**, not as benchmarks. Raw data: [perf.json](perf.json).

| Metric | Result |
|---|---|
| DOMContentLoaded (ms) | 64 |
| load event (ms) | 69.9 |
| overlay mounted at (ms since navigation start) | 63.7 |
| mountFlagscope() call, panel closed (ms, median of 20 x 5 runs; timer resolution 0.1 ms) | 0.1 |
| open() = first full render of the Doctor tab (ms, same sample) | 0.9 |
| Doctor diagnose() on a live snapshot (ms, median / p95 of 300 x 5 runs) | 0 / 0.1 |
| JS heap after load + one purchase (MB) | 3.9 |
| JS heap after 200 open/close cycles (MB) | 2.1 |
| DOM nodes after cycles | 1779 |
| JS event listeners after cycles | 18 |
| Bundle: flagscope `dist/index.js` (unminified ESM) | 40411 B, 13366 B gzip |
| Bundle: lab app (app + SDK + flagscope, unminified) | 133557 B, 37381 B gzip |

Notes: the overlay mounts during page load (in the same ~50-65 ms as DOMContentLoaded on a local server); the timer resolution is 0.1 ms, so the "0" and "0.1" values mean "below timer resolution". Heap after 200 open/close cycles is not larger than after load, DOM nodes do not grow, and the listener count is constant. Not measured: long-running sessions beyond 200 cycles, low-end devices, real network latency.
