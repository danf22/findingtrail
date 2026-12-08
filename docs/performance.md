# Listing performance with 50,000 comments (task 8.1)

Goal (performance requirement): common listing filters in under 2 s with at least 50,000 comments.

## How to reproduce

```
npm run perf
```

`scripts/perf/listing.perf.ts` generates a synthetic dataset with `generateDemoDataset({ prCount })`, tuning `prCount` until it exceeds 50,000 comments. It measures `createDataSource(...).listThreadRows` (filtering with `applyFilters`, credential masking and 25-row pagination) and the dashboard's `buildSnapshots` / `aggregateSnapshots`. Each operation runs once as warm-up plus 15 timed runs; the script reports the median and p95 and exits with code 1 if any p95 exceeds 2000 ms.

## Results of the recorded run

- Dataset: 51,981 comments, 22,650 threads, 4,536 PRs (`prCount` = 4536).
- Environment: Node v23.6.1, Apple M1 (8 cores), 16 GiB RAM, darwin/arm64.

| Operation | Results | Median (ms) | p95 (ms) |
|---|---:|---:|---:|
| listing: no filters | 22650 | 26.6 | 32.3 |
| listing: repo | 5552 | 7.1 | 9.1 |
| listing: severity critical | 5718 | 8.7 | 9.3 |
| listing: unresolved | 10004 | 12.9 | 13.9 |
| listing: free text | 4550 | 37.8 | 38.7 |
| listing: repo + severity + unresolved | 614 | 2.5 | 4.4 |
| listing: date range + type | 3187 | 7.8 | 8.5 |
| dashboard: buildSnapshots | 52 | 18.8 | 19.1 |
| dashboard: aggregateSnapshots (repo) | 52 | 1.1 | 1.3 |
| dashboard: aggregateSnapshots (all) | 52 | 4.5 | 5.8 |

Conclusion: every common filter stays under 40 ms (p95), far below the 2 s limit. No in-memory indexes were needed.

These numbers were recorded before the migration to the new Amplify backend and the English domain values. They were not re-measured for this document.

## Limits of this measurement

- It measures client-side filtering and pagination over data that is already loaded in memory. It does **not** measure the backend (PostgreSQL / Data API) latency or the initial download of the data, which was never tested against a deployed backend.
- Numbers depend on the machine; the ones above come from a single machine.
- The data is synthetic and the text queries use a word that is common in the dataset.
