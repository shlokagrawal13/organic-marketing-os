# Workspace Search Performance Evidence (`SEARCH-01J`–`SEARCH-01M`)

This document records the reproducible, disposable Native PostgreSQL 15.19 benchmark for workspace search across all five existing domains (`content`, `campaign`, `asset`, `publication`, `research`), plus combined (`all`) search.

No production query change, persistent DDL, Prisma schema edit, or migration is included on this branch. Raw structured evidence is saved in [search-01j-m-evidence.json](qa/search-01j-m-evidence.json) and can be reproduced with `scripts/benchmark-search-plans.mjs`.

## Decision

Submit **benchmark evidence and recommendations only**. Keep `apps/api/src/search-query.ts` unchanged for now.

Rationale:

- On the unindexed baseline, `WITH needle AS NOT MATERIALIZED (...)` is dramatically faster than the current materialized CTE on combined (`all`) searches because PostgreSQL 15 stops treating `needle.query` as an un-indexable parameter join and re-enables the existing `content_search_idx` plus tenant B-tree indexes.
- With the three valid immutable candidate GIN indexes added inside the disposable database, `NOT MATERIALIZED` still beats `current` on `heavy_all_common_page1` (`83.08 ms` vs `144.23 ms`), `heavy_all_common_newest_offset_1000` (`86.60 ms` vs `93.75 ms`), `heavy_all_empty_zero_match` (`12.18 ms` vs `12.96 ms`), `heavy_all_archived_included` (`84.57 ms` vs `87.16 ms`), and `isolation_foreign_only_term` (`13.23 ms` vs `13.97 ms`), **but** showed slightly higher warm-cache medians on `heavy_all_rare_term` (`17.45 ms` vs `14.24 ms`) and a few single-domain cases (`heavy_content_tie_order`: `1.66 ms` vs `1.08 ms`, `heavy_campaign_oldest_offset_400`: `14.14 ms` vs `11.97 ms`, `heavy_publication_prepared_newest`: `4.00 ms` vs `3.65 ms`), plus higher `sharedHitBlocks` on `heavy_all_common_page1` (`705` vs `478`).
- Because the benchmark ran on a single-host warm-cache synthetic fixture (`sharedReadBlocks = 0`), a production query change should ship together with an explicit index migration plan (including a safe `Asset` indexing strategy) and cold-cache validation rather than prematurely altering the hot query path alone.

## Fixture & Methodology (`SEARCH-01J`)

- **Engine**: Native PostgreSQL `15.19` on disposable local port `54400` (`29` repository migrations applied).
- **Synthetic skewed dataset (`11,791` total rows)**:
  - `heavy`: `9,400` rows (`4,000` ContentItem, `1,200` Campaign, `1,800` Asset, `1,200` PublicationIntent, `1,200` ResearchRecord)
  - `medium`: `1,150` rows (`500` / `150` / `200` / `150` / `150`)
  - `small`: `91` rows (`40` / `12` / `15` / `12` / `12`)
  - `foreign`: `1,150` rows (`500` / `150` / `200` / `150` / `150`)
- **Sampling**: `1` warm-up execution + `5` measured `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` runs per variant, executed on quiet CPU with zero disk reads (`sharedReadBlocks = 0`).
- **Scope**: Combined `all` and all five single-domain searches covering common/rare terms, zero-match, archived inclusion, UTC date windows, domain statuses, media types, `relevance`/`newest`/`oldest` sorts, tie-breaking, deep offsets (`400` and `1000`), small vs heavy tenant, and foreign-only terms.

## Immutability & Candidate GIN Indexes (`SEARCH-01K`)

PostgreSQL `pg_proc.provolatile` checks:

- `array_to_string(anyarray, text)` → `'s'` (`STABLE`)
- `array_to_tsvector(text[])` → `'i'` (`IMMUTABLE`)
- `to_tsvector(regconfig, text)` → `'i'` (`IMMUTABLE`)

Disposable candidate index probes:

- `Campaign_search_gin_candidate` — **created** (`114.838 ms`, `106,496 B`).
- `PublicationIntent_search_gin_candidate` — **created** (`126.184 ms`, `172,032 B`).
- `ResearchRecord_search_gin_candidate` — **created** (`133.122 ms`, `106,496 B`).
- `Asset_name_gin_candidate` (`to_tsvector('simple', name)`) — **created** (`107.611 ms`, `131,072 B`), **not matched** by the full `name || ' ' || array_to_string(tags, ' ')` query predicate.
- `Asset_exact_expr_probe` (`to_tsvector('simple', name || ' ' || array_to_string(tags, ' '))`) — **rejected** by PostgreSQL: `ERROR: functions in index expression must be marked IMMUTABLE`. Never falsely mark `array_to_string` as `IMMUTABLE`.

400-row batch write probe:

- Before extra indexes: `303.67 ms`
- After candidate indexes: `273.21 ms`
- Delta: `-30.46 ms` (local timing noise at 400 rows; does not imply negative index maintenance cost).

Table vs total index sizes after candidate indexes:

- `ContentItem`: heap `1,384,448 B`, indexes `1,236,992 B`
- `Asset`: heap `761,856 B`, indexes `974,848 B`
- `PublicationIntent`: heap `557,056 B`, indexes `737,280 B`
- `ResearchRecord`: heap `507,904 B`, indexes `589,824 B`
- `Campaign`: heap `311,296 B`, indexes `327,680 B`

## Query Variant Medians & Plans (Quiet CPU, Warm Cache)

### Baseline (existing repo indexes only)

| Case                                  | Rows | `current` med / p95 (ms) | `not_materialized` med / p95 (ms) | `inline_tsquery` med / p95 (ms) | Seq Scans (`current` → `not_materialized`) |
| ------------------------------------- | ---: | -----------------------: | --------------------------------: | ------------------------------: | ------------------------------------------ |
| `heavy_all_common_page1`              |   21 |          207.81 / 238.44 |                   108.98 / 111.75 |                 115.04 / 174.37 | 5 → 1 (`ResearchRecord`)                   |
| `heavy_all_common_newest_offset_1000` |   21 |          249.15 / 273.29 |                   115.43 / 119.83 |                 112.86 / 115.17 | 5 → 1 (`ResearchRecord`)                   |
| `heavy_all_rare_term`                 |   10 |          150.99 / 164.54 |                    91.79 / 112.51 |                 117.70 / 141.49 | 5 → 1 (`ResearchRecord`)                   |
| `heavy_all_empty_zero_match`          |    0 |          157.88 / 159.44 |                    78.41 / 175.18 |                   68.45 / 73.01 | 5 → 1 (`ResearchRecord`)                   |
| `heavy_all_archived_included`         |   21 |          180.64 / 205.19 |                   103.15 / 111.84 |                  98.67 / 111.09 | 5 → 1 (`ResearchRecord`)                   |
| `heavy_content_tie_order`             |   51 |              2.34 / 4.02 |                       2.25 / 3.62 |                     2.38 / 3.08 | 0 → 0                                      |
| `heavy_content_status_date`           |   21 |              8.88 / 9.25 |                      9.15 / 12.83 |                    9.54 / 17.60 | 0 → 0                                      |
| `heavy_campaign_oldest_offset_400`    |   21 |            25.27 / 33.85 |                     31.17 / 34.05 |                   24.85 / 33.79 | 0 → 0                                      |
| `heavy_asset_video_rare`              |    0 |              5.48 / 8.49 |                       5.07 / 7.02 |                     7.61 / 8.14 | 0 → 0                                      |
| `heavy_publication_prepared_newest`   |   21 |             9.79 / 11.99 |                      8.77 / 14.13 |                   10.03 / 12.57 | 0 → 0                                      |
| `heavy_research_accepted_date_newest` |   21 |             9.91 / 13.51 |                     13.52 / 14.07 |                    9.10 / 16.78 | 1 → 1 (`ResearchRecord`)                   |
| `small_all_common_page1`              |   21 |              3.29 / 3.92 |                       2.55 / 3.23 |                     2.45 / 3.11 | 0 → 0                                      |
| `small_all_rare_term`                 |    0 |              2.44 / 2.64 |                       2.10 / 2.54 |                     1.66 / 2.32 | 0 → 0                                      |
| `isolation_foreign_only_term`         |    0 |          132.17 / 161.19 |                     73.56 / 82.41 |                   78.73 / 80.43 | 5 → 1 (`ResearchRecord`)                   |

### Post-Index (with disposable candidate GIN indexes)

| Case                                  | Rows | `current` med / p95 (ms) | `not_materialized` med / p95 (ms) | `inline_tsquery` med / p95 (ms) | Seq Scans (`current` → `not_materialized`) |
| ------------------------------------- | ---: | -----------------------: | --------------------------------: | ------------------------------: | ------------------------------------------ |
| `heavy_all_common_page1`              |   21 |          144.23 / 200.54 |                    83.08 / 102.45 |                  87.78 / 163.18 | 2 (`Asset`, `ContentItem`) → 0             |
| `heavy_all_common_newest_offset_1000` |   21 |           93.75 / 115.87 |                    86.60 / 116.77 |                   75.60 / 97.89 | 1 (`Asset`) → 0                            |
| `heavy_all_rare_term`                 |   10 |            14.24 / 17.70 |                     17.45 / 22.61 |                   13.01 / 20.92 | 1 (`Asset`) → 0                            |
| `heavy_all_empty_zero_match`          |    0 |            12.96 / 17.70 |                     12.18 / 21.68 |                   13.78 / 19.50 | 1 (`Asset`) → 0                            |
| `heavy_all_archived_included`         |   21 |            87.16 / 97.51 |                    84.57 / 102.03 |                   95.28 / 99.63 | 1 (`Asset`) → 0                            |
| `heavy_content_tie_order`             |   51 |              1.08 / 1.25 |                       1.66 / 1.92 |                     1.76 / 1.96 | 0 → 0                                      |
| `heavy_content_status_date`           |   21 |            11.47 / 13.74 |                      8.10 / 10.33 |                   12.56 / 13.70 | 0 → 0                                      |
| `heavy_campaign_oldest_offset_400`    |   21 |            11.97 / 15.29 |                     14.14 / 16.33 |                   15.57 / 19.13 | 0 → 0                                      |
| `heavy_asset_video_rare`              |    0 |              7.45 / 8.65 |                       8.10 / 8.66 |                     6.76 / 9.17 | 0 → 0                                      |
| `heavy_publication_prepared_newest`   |   21 |              3.65 / 5.92 |                       4.00 / 6.79 |                     3.79 / 7.23 | 0 → 0                                      |
| `heavy_research_accepted_date_newest` |   21 |              6.25 / 6.75 |                       4.27 / 5.51 |                     4.69 / 6.53 | 0 → 0                                      |
| `small_all_common_page1`              |   21 |              2.40 / 3.98 |                       2.47 / 3.49 |                     2.55 / 3.62 | 0 → 0                                      |
| `small_all_rare_term`                 |    0 |              0.91 / 1.07 |                       0.61 / 0.76 |                     0.56 / 0.63 | 0 → 0                                      |
| `isolation_foreign_only_term`         |    0 |            13.97 / 22.90 |                     13.23 / 22.66 |                   11.98 / 13.31 | 1 (`Asset`) → 0                            |

## Result Parity & Contract Checks (`SEARCH-01L`)

- **14 / 14** benchmark cases matched identically across `current`, `not_materialized`, and `inline_tsquery` in both baseline and post-index phases (`currentMatchesIndexed = true`, `allVariantsMatchCurrentBaseline = true`, `foreignLeakAny = false`).
- Added unit contract regression test `tests/search-plan-contracts.test.ts` verifying bound pagination/filters, deterministic `kind ASC, id ASC` tie-breaking across all six kinds and three sort modes, archive guards, per-branch tenant binding, and exact `ContentItem`/`Asset` `to_tsvector` expressions.

## Bounded Concurrent Reads Post-Index (`SEARCH-01M`)

| Workers | Total Ops | Errors | Total Wall (ms) | Approx Ops/s | Median (ms) | p95 (ms) | Max (ms) |
| ------: | --------: | -----: | --------------: | -----------: | ----------: | -------: | -------: |
|       1 |         4 |      0 |          486.50 |         8.22 |       95.70 |   199.41 |   199.41 |
|       4 |        16 |      0 |          613.60 |        26.08 |      122.83 |   219.56 |   219.56 |
|       8 |        32 |      0 |          894.09 |        35.79 |      185.49 |   317.99 |   357.85 |

Throughput rose from `8.22` to `35.79` ops/s at 8 concurrent readers with `0` errors while median latency rose from `95.70 ms` to `185.49 ms` (CPU-bound warm-cache scans across `Asset` and `UNION ALL` branches on a single host). This is **not** a production load claim.

## Recommended Next Step

When search scale warrants a schema/migration PR:

1. Add the three immutable expression GIN indexes (`Campaign`, `PublicationIntent`, `ResearchRecord`) using `CREATE INDEX CONCURRENTLY` after validating write overhead on larger datasets.
2. For `Asset`, add a trigger-maintained `tsvector` column (or separate `to_tsvector('simple', name)` GIN + tag array GIN and split the predicate) instead of falsely marking `array_to_string` as `IMMUTABLE`.
3. Re-benchmark `WITH needle AS NOT MATERIALIZED (...)` on cold-cache staging-scale data with those indexes before changing `apps/api/src/search-query.ts`.
4. Keep `organizationId` filtering inside every `UNION ALL` branch and preserve deterministic tie-breaking (`kind ASC, id ASC`).

## Limitations

- Single-host loopback warm-cache results (`sharedReadBlocks = 0`) do not model cold-cache disk I/O, network round trips, or multi-tenant production concurrency.
- Earlier PGlite tests confirmed functional correctness only and cannot substitute for PostgreSQL 15 planner/GIN index timing; PGlite lacks realistic multi-worker concurrency and native GIN cost curves.
- `Asset` full-expression indexing remains unindexed until a schema migration introduces a maintained `tsvector` column or split predicate.

## Integration verification

The integration rerun used PostgreSQL 15.19 with 11,791 synthetic rows. Outside timed queries the harness now checks every returned kind and ID against source ownership and compares every projected field in order. All 14 cases matched across three variants before and after candidate indexes. The 52 concurrent read operations finished without errors. The full Asset expression probe failed as expected because PostgreSQL requires immutable functions. The harness now ignores psql startup files and checks shutdown before removing its temporary cluster.

See [integration evidence](qa/search01jm-integration-evidence.json). Other checks ran concurrently, so the original timing tables above remain separate from this correctness run.
