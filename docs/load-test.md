# Load test: 1 million pretend people (11 Dec 2026)

Run on a local copy of the Pahun database (Postgres 16, 4 cores, 15 GB memory) with every
migration applied, filled by `supabase/tests/load-fill.sql`:

| Rows | Count |
| --- | --- |
| People (profiles, admin user list) | 1,000,000 |
| Artisans with pages | 20,000 (100,000 pieces of work) |
| Follows | 5.1 million (one artisan has 250,000 followers) |
| Days active (last 30 days) | 3.0 million |
| Orders | 500,000 |
| Phones with notifications on | 600,000 |
| Database size after fill | 4.6 GB |

Measured with `supabase/tests/load-measure.sql` (best of 3, row rules on, as the real person or
staff member). Pass marks from the New app checklist.

## Before the fixes

| What broke | Cause | Fix (now in the migrations) |
| --- | --- | --- |
| Nightly KPI job timed out (over 2 min) | "First order within 7 days" looked up orders by a column with no index | Index `orders (patron_id, created_at)`; KPIs split into their own night job |
| A person's own profile 82 ms, own follows 214 ms (should be ~0.1 ms) | Row rules said "owner **or staff**"; the "or" stopped the database using the index, so every request read the whole table | Owner-only rules on people's tables; staff read through the admin's own functions |
| Staff check run once per row | `is_ops()` and `auth.uid()` in row rules were re-run for each row | Wrapped as `(select ...)` so each runs once per request, in every rule |
| Admin "orders newest 500" 183 ms | No plain index on order date | Index `orders (created_at desc)` |
| Admin numbers counted live over everyone (old ops pages) | Dashboard, KPIs, audiences counted 1M rows on every page open | Numbers kept ready in `ops_cache` / `ops_daily_stats` by timed jobs |
| Users list could ask for 100,000 rows; exact totals | Export and paging | 50 a page, export pages 1,000 at a time up to 10,000, totals capped at "10,000+" |
| Push campaign sent inside one request | Looped over the whole audience in the admin's request | Queue (`push_jobs`) + `push-worker`, 500 people a batch |

## After the fixes: 40 of 40 pass

| Measure | Time | Pass mark |
| --- | --- | --- |
| Admin screens (tiles, chart, monthly, KPIs, audiences, agents) | 0.1–0.2 ms | 500 ms |
| Admin users list, any sort, page 1 | 1.0–1.2 ms | 500 ms |
| Admin users list, page 200 | 5 ms | 500 ms |
| Admin users list with two filters | 20–21 ms | 500 ms |
| Search users by name / phone / common word | 40 / 13 / 22 ms | 100 ms |
| Admin orders and approvals lists | 0.5–4 ms | 500 ms |
| A person's profile, follows, orders | 0.0–0.1 ms | 200 ms |
| Public artisan and work lists | 0.1–3.6 ms | 200 ms |
| Followers page of the 250,000-follower artisan | 0.0 ms | 200 ms |
| Daily limit check | 0.1 ms | 100 ms |
| Notification batch of 500 (campaign / followers) | 18 / 2 ms | 1 s |
| Job: ops-stats (every 15 min) | 4.4 s | 60 s |
| Job: ops-stats-nightly (first night / normal) | 13.7 / 2.4 s | 60 s |
| Job: ops-kpis-nightly | 6.0 s | 60 s |
| Job: ops-segments (every 3 h) | 0.3 s | 60 s |
| Disk used after fill | 4.6 GB | under 50% of disk |

## What this does not prove yet

- **Server size.** This laptop-class machine is faster than Supabase's Micro server. Expect the
  timed jobs to take 3–5× longer there (ops-stats ~20 s, still under a minute). Repeat this test
  on the real project before launch, then before 50,000 and 200,000 users.
- **Disk.** 1 million people needs about 5 GB, so the disk should be at least 15 GB (3×) and the
  alarm fires at 70%.
- **Traffic.** Many phones at once (requests per second) was not tested; that needs the
  Supabase project. Next step: GitHub Actions load test against pretend accounts only.

## How to run it again

```bash
psql -f supabase/tests/supabase-stub.sql            # blank local Postgres only
for f in supabase/migrations/*.sql; do psql -f "$f"; done
psql -v n=1000000 -f supabase/tests/load-fill.sql   # about 6 minutes
psql -f supabase/tests/load-measure.sql
psql -f supabase/tests/load-clean.sql               # removes every pretend row
```

On the live project only with the owner's go-ahead: raise the disk first, pick a quiet hour,
and run load-clean.sql straight after.
