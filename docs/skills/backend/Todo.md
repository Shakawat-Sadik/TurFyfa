# Backend — To-do

**Covers:** `apps/api` (NestJS) except the bookings/payments module, plus `packages/contracts`
**PRD:** §1.4, §1.6, §4 (Epics 1–3, 7–10), §5.5–§5.9, §8, §10.1–§10.2, §11
**Scope:** Phase 0 + Phase 1. BullMQ, the outbox, outbound webhooks, Google OAuth and Redis caching are Phase 2.
**Needs first:** DevOps Phase 0 (monorepo), Database Phase 0 (schema)
**Hands off to:** Payments (team creation on confirm, closures → cancellations), Frontend (contracts, endpoints), Testing (`bootstrap.ts`, injectable providers)

[← Back to index](../../Todo.md)

---

## Phase 0 — Foundation

### Scaffold (§1.4)

- [ ] NestJS 12 on Node.js 26 LTS, Express 5 adapter, TypeScript `^6` strict
- [ ] ESM project: `"type": "module"`, `"module": "nodenext"`, relative imports end in `.js`, no circular imports
- [ ] `src/bootstrap.ts` exports `appOptions` and `configureApp(app)`; `main.ts` is three lines on top of them (the §14.6 test harness depends on this)
- [ ] `appOptions`: `rawBody: true`, `routeResolutionStrategy: "specificity"`, `return503OnClosing: true`
- [ ] `configureApp`: `trust proxy`; CORS for `WEB_ORIGIN` with credentials (registered before `/trpc`); global prefix `api` excluding `healthz` and `readyz`; global `StandardSchemaValidationPipe` with `toFieldErrors`; `enableShutdownHooks()` (leave `forceCloseConnections` off)
- [ ] Config loading for every variable in `.env.example`

### Cross-cutting

- [ ] `ResponseEnvelopeInterceptor` + `AllExceptionsFilter` → `{ success, message, data }`, with `errors[]` (`path`, `message`) on validation failures (§11.2)
- [ ] Status mapping: 400 · 401 · 403 · 404 · 409 (incl. Postgres `23505`) · 422 · 429 · 500 (§11.2)
- [ ] Database module wrapping `createDb()` from `packages/db`; Redis client module
- [ ] `SoftDeleteRepository`: adds `isDeleted = false` to every read, turns delete into an update, explicit `withDeleted()` variants for admin restore (§10.1)
- [ ] Injectable `Clock`. Application code never calls `new Date()` (§14.3)
- [ ] Rules convention: pure `*.rules.ts` beside each service, importing nothing from Nest, Drizzle, Redis or the clock (§14.4)
- [ ] `Mailer` (Resend) behind an injectable provider so tests can swap it (§14.3)
- [ ] `@nestjs/terminus`: `/healthz` (process alive) and `/readyz` (Postgres + Redis), with a custom Postgres indicator on `HealthIndicatorService` (§1.7)
- [ ] `@nestjs/schedule` registered (every Phase 1 sweep runs on it)

### `packages/contracts` (§10.2)

- [ ] Package setup; Zod schemas per module, with types from `z.infer` (no hand-written duplicates)
- [ ] Envelope schemas (success and error)
- [ ] `fixtures/`: one fixture per response schema (contract tests and MSW use them, §14.5)
- [ ] Once the matching schemas exist, tell Frontend so `apps/web/src/lib/api-types.ts` can be deleted

---

## Phase 1 — Core

### Auth (Epic 1, §11.4)

- [ ] `POST /register`: bcrypt cost 12, role Player or Turf Manager, sends the verification email
- [ ] `POST /login`: 15-minute access token in the body, 7-day refresh token in an `httpOnly` cookie, stored hashed in `refresh_tokens`
- [ ] `POST /refresh`: rotate. Replaying a used token revokes the whole family and raises a `REFRESH_TOKEN_REUSE` alert. Frozen or banned accounts can't refresh
- [ ] `POST /logout`: revoke and clear the cookie with the same `path` and `domain` it was set with
- [ ] Cookies through Nest 12's `@Cookies()` and `httpAdapter.setCookie()`. `maxAge` is in **seconds** (§1.4)
- [ ] `POST /verify-email`, `POST /forgot-password` (5 per 15 min), `POST /reset-password` (revokes all refresh tokens). Tokens are single-use, time-boxed, stored as SHA-256, sent via Resend
- [ ] Demo player, manager and admin accounts work only in seeded/staging environments

### Guards and rate limits (§11.3, §5.5)

- [ ] `JwtAuthGuard`: verify the token **and** load `accountStatus` from Postgres on every protected call (401 / 403)
- [ ] `RolesGuard` + `@Roles()`, `EmailVerifiedGuard` (booking, hosting, applying), `@Public()`
- [ ] Ownership checked in services, not guards
- [ ] `@nestjs/throttler` with Redis storage: public forms 5/hour per IP; per-user limits on booking, join requests and reviews; global chat 1 per 2 s; DMs 10/min

### Players and profiles (Epics 1–2, §11.5)

- [ ] `POST /players`: creates `PlayerProfile` + 6 `PlayerAttribute` rows; self-ratings capped at 40–95
- [ ] `PATCH /players/:id`: mutable fields only. Reject `selfRating` writes once any endorsement exists, with a message pointing to an admin dispute. `value` is never client-writable
- [ ] Positions: 1–3 of ST, CF, LW, RW, LM, RM, CAM, CM, CDM, CB, LB, RB, GK. Preferred payment vectors stored as a display preference only
- [ ] Tri-state status (Idle / Organizing / Interested) plus a Phase 1 sweep that returns expired windows to Idle
- [ ] `GET /players` (status, position, difficulty tier, paginated), `GET /:id`, `DELETE /:id` (self or admin, soft)
- [ ] `PUT /:id/locked-position`; `GET /:id/analytics` (radar + match-history aggregates)

### Rating engine (Epic 10)

- [ ] `ratings/rating.rules.ts`:
  - [ ] running average `(Aₚ × Nₚ + E) / (Nₚ + 1)` over the last 2 years
  - [ ] self-rating counts as the first endorsement and stands alone when nothing newer exists
  - [ ] above 95 needs 10 distinct endorsers
  - [ ] position ratings rounded; overall = the first-listed position; a locked position stays first
  - [ ] trait score: strength at ≥ 10, weakness at ≤ −25, top 5 per side, tie-breaks by ticks then A–Z
  - [ ] input outside 40–100 snaps to the bound
- [ ] Difficulty Ladder rules: 7 tiers plus the Superstar ranks Gold (96) → Champion (100) (Epic 2)
- [ ] `POST /players/:id/endorsements`: 422 unless both played the accepted match and this endorser hasn't endorsed this player for it; recalculates in the same request
- [ ] `GET /players/:id/endorsements`: approved comments only; anonymous ones without the endorser (admins still see them)
- [ ] Daily sweep dropping endorsements older than 2 years; full recalculation when an admin changes a setting

### Venues (Epic 3, §11.6)

- [ ] CRUD: `POST` (manager), `PATCH` / `DELETE` (owner or admin, soft), incl. `minDepositPercent` (1–100) and `autoApproveBookings`
- [ ] `GET /venues`: search across title, description and location; filters (surface, price range, rating, `timeType`); sort (price ↑, rating ↓, newest); cursor pagination
- [ ] `GET /venues/:id/analytics`: peak-hours bar and rating distribution, aggregated server-side (§8)
- [ ] `POST /uploads/signature`: Cloudinary signed-upload payload. The API secret never leaves the server

### Schedule and slots (Epic 3, §11.7)

- [ ] `schedule/slot-generation.rules.ts`: `floor((close − open) / length)` per window with the leftover reported; several windows per day; a window that runs past midnight stays on its opening day; Dhaka wall clock → UTC; skip overlaps with kept held, booked or hand-edited slots
- [ ] Time-type rule: fixed windows, Night wraps midnight, price bands never change a slot's type
- [ ] Price precedence rule: one date > date range > always > band price; newer wins within a kind; weekend price on Friday and Saturday; band chosen by start time
- [ ] `GET` / `PUT /venues/:venueId/schedule`; `POST …/schedule/preview` (writes nothing). Bands can't overlap and must cover every opening hour
- [ ] Forward-only edits: replace only future, un-edited `AVAILABLE` slots
- [ ] Rolling generator: `@nestjs/schedule` cron at 00:05 Asia/Dhaka, idempotent through `live_slot_start_time`. Raising "days generated" fills at once, lowering it removes available slots beyond it, and "days shown" can never exceed "days generated"
- [ ] Special prices: `GET` / `POST` / `DELETE /venues/:venueId/price-rules`, repricing matching future available slots
- [ ] Closures: `POST` / `DELETE /venues/:venueId/closures` (manager and admin). Remove available slots, return the bookings inside the range (handed to Payments for refund-gated cancel), rebuild on reopen
- [ ] Slots: `GET /venues/:venueId/slots` (players see only the days shown), `POST` one-off (`isOverridden`, 409 on overlap), `GET` / `PATCH` / `DELETE /slots/:id`, `PATCH /slots/bulk` (skips held/booked slots and lists them). 409 on editing a held or booked slot

### Teams and matchmaking (Epic 2, §11.9)

- [ ] Service method that creates the `Team` + `CAPTAIN` membership inside the caller's transaction (Payments calls it on confirmation). Roster cap comes from the format (12 for 6v6)
- [ ] `GET /teams` (recruiting teams, for the Difficulty Ladder), `GET /:id`, `PATCH /:id` (name, recruiting), `PUT /:id/vice-captains` (≤ 2, until kickoff)
- [ ] `POST /:id/requests` (join request, or a captain-only direct offer); `PATCH /:id/requests/:requestId` (captain or VC for requests, the player for offers)
- [ ] Accepting invalidates the player's other requests and offers for the same Dhaka day in the same transaction; `one_match_per_day` violation → 409
- [ ] `DELETE /:id/members/me`: 6-hour cooldown; within 2 h of kickoff → `LATE_PULL_OUT` alert; roster frozen at kickoff; the captain can't withdraw
- [ ] Booking cancelled → team soft-deleted and members notified, with no cooldown for them

### Matches and match log (Epic 9, §11.13)

- [ ] 5-minute sweep:
  - [ ] completes ended `CONFIRMED` bookings
  - [ ] creates a `Match` + a `MatchLogEntry` per roster player, with snapshots
  - [ ] increments `matchesPlayed` and notifies the captain and VCs (`MATCH_RESULT_DUE`)
  - [ ] closes vote windows and expired submission windows
- [ ] `POST /matches/:id/result`: captain or VC with access (7 days, or that person's next kickoff, whichever is first); `playerStats` only for roster players; one resubmission
- [ ] `PUT /matches/:id/result/vote`: anyone but the submitter, changeable until the window closes. Accepted with no votes or ≥ 60 % up of votes cast
- [ ] Verdicts:
  - [ ] disputed: send the "please resubmit" message
  - [ ] discarded: hard-delete the result
  - [ ] accepted: increment `verifiedMatches`, goals, assists and stars in the same transaction, open endorsements, send `ENDORSEMENT_REQUEST`
- [ ] Vote-request emails via Resend, plus an in-app notification at every step
- [ ] `GET /matches/:id`; `GET /players/:id/match-log`; `PUT` / `DELETE /players/:id/match-log/:entryId/pin` (max 5)
- [ ] History limit: 20 most recent plus up to 5 pinned; prune on new log and on unpin; never prune an in-progress result; hard-delete a `Match` with no entries left

### Reviews (§11.9)

- [ ] `POST /reviews`: create or update, one per player per venue. The author must have a match there in their history. Writing again after a delete restores the row
- [ ] `GET /reviews?venueId=`, update, delete

### Clubs (Epic 7, §11.10)

- [ ] Every endpoint in §11.10. Second membership → 409 (via `23505`); 30-member cap; tag is 3–5 uppercase letters and can change once (`tagChangedAt`, then 422)
- [ ] Create → `CLUB` chat room + owner `ChatRoomMember` in the same transaction (§10.1)
- [ ] Invites and join requests send a `CLUB_INVITE` notification. Accepting adds the player to the club chat room. Kicking removes both memberships
- [ ] Hourly `@Interval` sweep marks invites `EXPIRED` after 48 h
- [ ] Invite search: fuzzy display name (≥ 3 chars) or exact ID, excluding members, players already in a club and pending invitees
- [ ] Promote / demote; disband (soft-delete the club, hard-delete memberships and invites)
- [ ] ⚠️ Transfer ownership: Epic 7 requires it but §11.10 has no endpoint (index open question 6)
- [ ] Average overall rating computed at query time, cached 60 s

### Chat (Epic 8, §11.12)

- [ ] Global room (single seeded row): `GET` / `POST /chat/global` (Turf Manager → 403), `DELETE /global/:messageId` (admin, tombstone)
- [ ] Club rooms: `GET` / `POST` / `DELETE /chat/clubs/:clubId…` (owner, club admin or global admin can delete)
- [ ] 200-message buffer: delete older rows in the same transaction as the insert (`postGlobal`, `postClub`)
- [ ] DMs: permission matrix (§8.3); reuse an existing `DIRECT` room; history 20 per page, cursor-based; thread list with unread counts; mark read; `DIRECT_MESSAGE` notification
- [ ] `onBehalfOfClubId` allowed only for Club Admins messaging a Turf Manager
- [ ] Plain text, ≤ 500 characters

### Notifications (§5.9, §11.9)

- [ ] Create `Notification` rows for every event in §5.9: booking confirmed / cancelled / refunded, join request, offer, club invite, DM, each match-result step, endorsement request
- [ ] `GET /notifications`, `PATCH /:id/read`, `PATCH /read-all`

### Admin (§5.8, §11.9)

- [ ] `GET` / `PATCH /admin/alerts` (Dispute Center)
- [ ] `PATCH /admin/users/:id/status`: freeze, limit or ban, effective on the user's next request
- [ ] `GET /admin/metrics`: GMV, booking volume, active users, cancellation rate
- [ ] Venue moderation for `/admin/venues`
- [ ] Rating settings: `GET` / `PUT /rating-settings`; `PUT /position-weights/:position` (422 unless the six sum to 1.00); `/traits` CRUD (retire, never delete)
- [ ] Comment moderation: `GET /endorsements?commentStatus=PENDING`, `PATCH /endorsements/:id/comment`, `DELETE /endorsements/:id` (recalculates the player)

### Public forms and landing (§5.2–§5.3, §11.9)

- [ ] `POST /contact` (store + forward via Resend) and `POST /newsletter` (a repeat is a no-op), 5/hour per IP
- [ ] ⚠️ Landing live counters (active bookings, registered teams, vetted venues) from real aggregates, cached 60 s. No endpoint in §11
- [ ] ⚠️ Player monthly spend and manager 12-month revenue aggregates. §11 only defines the public analytics endpoints

### API surface and docs

- [ ] Swagger UI at `/docs`, generated from the same schemas (§10.2, §20)
- [ ] Postman collection + environment committed (§20)
- [ ] ⚠️ tRPC at `/trpc` (§11.14): `publicProcedure`, `protectedProcedure` (auth + `accountStatus`), `roleProcedure`; export the `AppRouter` type. §15 puts it in Phase 1 but §11 tags it `[EXTENSION]` (index open question 1)
