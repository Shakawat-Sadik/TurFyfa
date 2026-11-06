# Testing & QA — To-do

**Covers:** test harness, fakes, factories, and every `[REQUIRED]` suite in §14
**PRD:** §14.1–§14.8, §14.11, §14.13
**Scope:** Phase 0 + Phase 1. Playwright E2E (§14.9) and worker/realtime tests (§14.10) are `[EXTENSION]`.
**Rule:** a feature's tests land with the feature, not after it (§14).

[← Back to index](../../Todo.md)

---

## Phase 0 — Harness

### Tooling (§14.1)

- [ ] Vitest in every TypeScript package; `apps/api` uses `unplugin-swc` so Nest DI gets decorator metadata
- [ ] `apps/api/vitest.config.ts` with `unit` and `integration` projects, and the v8 coverage gate on `src/**/*.rules.ts` (90 % lines and branches) (§14.11)
- [ ] `@vitest/eslint-plugin`, so a committed `.only` fails lint
- [ ] `apps/web`: Vitest (jsdom), React Testing Library, `user-event`, `jest-dom`, MSW
- [ ] fast-check in `apps/api`, `packages/contracts` and `packages/db`
- [ ] Root scripts: `pnpm test` (no containers) and `pnpm test:int` (Docker or Podman) (§14.13)
- [ ] Podman setup documented for local runs (§14.13)

### Integration harness (§14.6)

- [ ] `globalSetup` starts one Postgres 16 and one Redis container per run (Testcontainers)
- [ ] Apply the committed migrations with `drizzle-kit migrate` into a template database. Never `push`
- [ ] Each test file gets its own database (`CREATE DATABASE … TEMPLATE`) and its own Redis key prefix. Nothing calls `FLUSHALL`
- [ ] Build the app with `Test.createTestingModule({ imports: [AppModule] })`, `appOptions`, `configureApp(app)` and `app.init()`, then hand it to Supertest
- [ ] Test database pool of at least 10 connections (§14.7)
- [ ] Fakes in `apps/api/test/fakes/`, scriptable per test: `SslcommerzClient`, `StripeClient`, `Mailer`, `GeoIpLookup`
- [ ] Factories in `apps/api/test/factories/` (`createVerifiedPlayer()`, `createVenueWithSchedule()`, `createAvailableSlot({ startsAt })`, …). Never the dev seed
- [ ] Stripe helper: sign payloads with `stripe.webhooks.generateTestHeaderString()` and post raw bytes
- [ ] Seed test: the seed runs on an empty database and the demo credentials log in

### Ground rules for every suite (§14.3)

- Mock only at the process boundary. Never mock Postgres or Redis.
- No rollback-per-test.
- Unit tests pin `now`. Integration tests move the data, not the clock.
- Assert the outcome (booking status, slot lifecycle, alerts, notifications), not only the status code.
- Every worked example in the PRD is a test. Every bug fix ships with a test that fails without it. A flaky test is a bug.
- Phase 1 sweeps are tested by calling the sweep method directly.

---

## Phase 1 — Suites

### Unit: domain rules (§14.4)

- [ ] Slot generation, including "07:00–23:00 at 90 min → 10 slots · 40 min unused", windows past midnight, Dhaka → UTC, no overlap with kept slots
- [ ] Time-type classification at every edge: 04:59/05:00, 11:59/12:00, 16:59/17:00, 19:59/20:00
- [ ] Price precedence
- [ ] Difficulty Ladder: every tier edge (69/70 … 95/96) and the Superstar ranks
- [ ] Rating engine: running average, 2-year window, self-rating, 10 distinct endorsers above 95 (9 → capped; one endorser twice counts once), rounding, locked position, trait thresholds 9/10 and −24/−25, top 5 + tie-breaks, 40–100 snapping, the striker example = 94
- [ ] Position weights: every default row sums to 1.00; a bad row → 422
- [ ] Self-ratings: 40–95 cap; frozen after the first endorsement
- [ ] Vote rule: no votes → accepted; 3 up / 2 down → accepted; one down → disputed; one resubmission only
- [ ] Result windows: the Sadik / Shakkhor / Srishty example as written
- [ ] Cooldowns: 6 h on withdrawal; `LATE_PULL_OUT` within 2 h; roster frozen at kickoff; the captain can't withdraw
- [ ] Refund policy: exactly 6 h vs 5 h 59 m; manager cancel; platform fault
- [ ] Booking state machine: every allowed and disallowed transition; the manager-cancel guard
- [ ] Money: ৳500 → `"500.00"` and `50000`; IPN `"500.00"` → 500; an amount mismatch doesn't confirm
- [ ] Gateway detection
- [ ] Match history: 20 + 5 pinned; an unpinned match rejoins the 20; an in-progress result is never pruned
- [ ] Hold window: 14 m 59 s vs 15 m 00 s
- [ ] Deposits: ৳1,250 at 30 % → ৳375; ৳1,001 at 30 % → ৳301; 0 and 101 rejected; no deposit option at 100 %
- [ ] Approval deadline: payment + 9 h or kickoff, whichever is first; a later decision is refused
- [ ] Clubs: tag format; 30-member cap including the owner
- [ ] Property-based (fast-check): slot generation, weights round-trip for every position × every overall 40–100, price precedence, rating average stays within bounds

### Contract (§14.5)

- [ ] Every fixture in `packages/contracts/fixtures/` parses with its schema
- [ ] Every integration test parses the response body with its schema and the envelope schema

### Integration (§14.6)

- [ ] Auth and sessions: bcrypt cost 12, token pair, rotation, reuse revokes the family + alert, frozen user → 403 and can't refresh, `EmailVerifiedGuard`
- [ ] Access-control matrix: every route × (anonymous, unverified player, player, manager, admin). The route list comes from the OpenAPI document, and the test fails on any route missing from it. Includes manager ownership of venues, schedules and slots
- [ ] HTTP layer: `/bookings/export` isn't captured by `/:id`; `/slots/bulk` reaches the bulk handler; envelopes, incl. `errors[]`; CSV outside the envelope; `/healthz` and `/readyz`
- [ ] Data integrity: each partial unique index → `23505` → 409; captains exempt from `one_match_per_day`; slot job run twice; soft delete and `withDeleted()`; a soft-deleted slot doesn't block recreating its start time
- [ ] SSLCommerz: the redirect alone confirms nothing; a form-encoded `VALID` IPN confirms and creates the team; `INVALID` and a mismatched amount change nothing; a duplicate returns `200` and confirms once; a deposit confirms as `DEPOSIT_PAID`; a late IPN is refunded and raises `LATE_PAYMENT_REFUND`
- [ ] Stripe: a tampered body or wrong secret is rejected; `succeeded` twice confirms once; `payment_failed` releases the slot; `charge.refunded` completes the cancellation; a late `succeeded` is refunded
- [ ] Deposits and approval: `onlineAmount` sent, never `amount`; no deposit at 100 %; `AWAITING_APPROVAL` locks the slot without a team; approve / reject / deadline sweep / approve after deadline → 422; balance mark only on the manager's own venue; report → `USER_REPORT`
- [ ] Refund gate: a failed refund leaves `REFUND_PENDING`, the slot locked and an alert raised; a manager cancel is refused until the refund succeeds
- [ ] Hold expiry: a hold older than 15 min is cancelled, the slot is `AVAILABLE`, the Stripe intent is cancelled
- [ ] Schedule: a save keeps held, booked and hand-edited slots; a closure lists paid bookings but doesn't cancel them; overlapping one-off slot → 409; editing a held or booked slot → 409
- [ ] Teams: same-day invalidation in one transaction; at most 2 VCs; roster cap by format
- [ ] Matches and ratings: the submitter can't vote; a submission after the window → 422; non-roster `playerStats` rejected; acceptance increments counters in the same transaction; endorsing before acceptance or twice → rejected; `selfRating` can't be written after an endorsement
- [ ] Clubs and chat: a second membership → 409; the 31st member is refused; the tag changes once, then 422; the 201st message deletes the oldest in the same transaction; a manager posting globally → 403; the DM matrix in both directions; a second DM reuses the room; posting faster than once per 2 s → 429
- [ ] Public forms: the 6th `POST /api/contact` in an hour from one IP → 429, with the IP read through `trust proxy`

### Concurrency (§14.7)

- [ ] 50 distinct verified players claim one slot in parallel → exactly one 201, 49 × 409, one contract
- [ ] The same test in a second file that first drops `booking_active_slot`, which proves the atomic claim alone. Check it fails against a deliberate select-then-update before trusting it
- [ ] Two captains accept the same player for the same Dhaka day → one membership, one 409
- [ ] The same IPN twice at the same moment → one confirmation, both `200`
- [ ] The same Stripe event twice at the same moment → one confirmation
- [ ] One player accepts two club invites at once → one membership
- [ ] The 30th and 31st members accept at once → roster stops at 30
- [ ] An IPN validated while the hold-expiry sweep runs → confirmed or released and refunded, never both
- [ ] A manager approves while the approval-deadline sweep runs → confirmed or refunded, never both
- [ ] The slot-horizon job started twice at once → no duplicate slots

### Component (§14.8)

Query by role, label and text only. MSW serves the contract fixtures. No whole-tree snapshots.

- [ ] Endorsement form: slider ↔ number box both ways; 38 → 40, 104 → 100; the overall fills all six; editing an attribute recalculates the overall; trait tags move in and out of the list and can't be both strength and weakness
- [ ] Registration: 1–3 positions; "Others" reveals the text field; self-ratings outside 40–95 refused by the shared schema
- [ ] Schedule wizard: preview shows "10 slots · 40 min unused"; overlapping bands and uncovered hours are flagged
- [ ] Slot calendar: an optimistic edit rolls back with an explanation on 409
- [ ] Promo price: the base price is struck through beside the discount
- [ ] Checkout: deposit offered only below 100 %, showing the deposit, the balance due at the venue and the full price
- [ ] Chat drawer: a Turf Manager sees the banner instead of the Global input; the Club tab is hidden without a membership
- [ ] Explore filter bar: changing a filter updates the URL, and loading that URL restores the filters
- [ ] Empty states: every list named in §5.5 shows its designed empty state
