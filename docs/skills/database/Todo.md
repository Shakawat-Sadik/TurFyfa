# Database — To-do

**Covers:** `packages/db`: Drizzle schema, relations, indexes, migrations, seed
**PRD:** §1.4, §10, §10.1, §20
**Scope:** Phase 0 + Phase 1. §10 specifies the whole Phase 1 schema, so most of this lands in Phase 0. The outbox, outbound webhook and OAuth tables are Phase 2.
**Needs first:** DevOps Phase 0 (monorepo, Supabase project)

[← Back to index](../../Todo.md)

---

## Phase 0 — Foundation

### Package setup (§1.4, §10)

- [ ] `drizzle-orm` 0.45 + `drizzle-kit` 0.31 over `node-postgres`. Stay on 0.x until 1.0 leaves beta (1.0 replaces `relations()`)
- [ ] `drizzle.config.ts`: `schemaFilter: ["public"]` (Supabase's `auth`/`storage` schemas untouched), migrations over `DIRECT_URL`
- [ ] `src/client.ts` exporting `createDb()` on `DATABASE_URL` (pooler). No `casing` option: tables are snake_case, columns keep their camelCase TS keys
- [ ] Column helpers: `timestamptz()` (UTC, no opt-out), `createdAt` / `updatedAt`, `softDelete()` (`isDeleted` + `deletedAt`)
- [ ] Export row types via `$inferSelect` / `$inferInsert` under the entity names the PRD uses (`BookingContract`, `SlotConfiguration`, …)
- [ ] `src/relations.ts`

### Enums (§10)

- [ ] `user_role`, `account_status`, `match_status_state`, `attribute_code`, `surface_type`, `player_format`, `slot_time_type`, `slot_lifecycle`, `booking_status`, `payment_status`, `refund_status`, `payment_option`, `position`, `team_member_role`, `request_direction`, `request_status`, `admin_alert_type`, `admin_alert_status`, `notification_type`, `payment_gateway`, `club_privacy`, `club_member_role`, `club_invite_direction`, `club_invite_status`, `chat_room_type`, `chat_sender_permission`, `match_result_status`, `vote_value`, `trait_kind`, `moderation_status`, `price_rule_scope`

### Tables (§10), grouped as in the PRD

- [ ] Identity: `users`, `player_profiles`, `player_attributes`
- [ ] Ratings: `endorsements`, `endorsement_scores`, `traits`, `endorsement_traits`, `position_weights`, `rating_settings`
- [ ] Venues and schedule: `field_venues` (incl. `slotHorizonDays`, `bookingWindowDays`, `minDepositPercent`, `autoApproveBookings`), `venue_opening_windows`, `venue_price_bands`, `venue_price_rules`, `venue_closures`
- [ ] Slots: `slot_configurations` (`slotDate`, `startsAt`/`endsAt`, `timeType`, `lifecycle`, `holdExpiresAt`, `isOverridden`)
- [ ] Bookings: `booking_contracts` (incl. `paymentOption`, `onlineAmount`, `approvalDeadlineAt`, `balanceCollectedAt`, `paymentGateway`, `sslTranId`, `sslBankTranId`, `stripePaymentIntentId`)
- [ ] Reviews: `reviews`
- [ ] Teams: `teams`, `team_memberships`, `team_join_requests`
- [ ] Match log: `matches`, `match_log_entries`, `match_result_submissions`, `match_result_player_stats`, `match_result_votes`
- [ ] Clubs: `clubs`, `club_memberships`, `club_invites`
- [ ] Chat: `chat_rooms`, `chat_room_members`, `chat_messages`
- [ ] Admin and notifications: `admin_alerts`, `notifications`
- [ ] Auth support: `email_verification_tokens`, `password_reset_tokens`
- [ ] Public forms: `contact_messages`, `newsletter_subscribers`
- [ ] ⚠️ `refresh_tokens` (hashed, `familyId`) and `idempotency_keys`: listed under "EXTENSION TABLES" in §10 but needed in Phase 1 (index open questions 2–3)

### Constraints and indexes (§10.1)

- [ ] The three partial unique indexes, declared with `uniqueIndex().on().where()` so `drizzle-kit generate` writes them:
  - [ ] `booking_active_slot` on `booking_contracts ("slotId") WHERE status IN ('HELD','AWAITING_APPROVAL','CONFIRMED')`
  - [ ] `one_match_per_day` on `team_memberships ("playerId", "matchDate") WHERE role <> 'CAPTAIN'`
  - [ ] `live_slot_start_time` on `slot_configurations ("fieldId", "startsAt") WHERE "isDeleted" = false`
- [ ] Unique: `club_memberships.userId` (one club per player); `club_invites (clubId, inviteeId, direction)`; `reviews (authorId, venueId)`; `teams.bookingContractId`; `users.email`
- [ ] Foreign-key delete rules: `notifications.related*Id` → `set null`; a `Match` cascades to its submissions, stats and votes; endorsements, reviews and notifications pointing at a match → `set null`
- [ ] Query indexes from §10 (e.g. `field_venues (surfaceType, rating)` for Explore, `slot_configurations (fieldId, slotDate)`, `slot_configurations (lifecycle)` for the hold sweep)

### Migrations (§20)

- [ ] First migration with `drizzle-kit generate`; commit it together with `drizzle/meta` snapshots
- [ ] Never `drizzle-kit push` against Supabase
- [ ] Document the raw-SQL rule: columns are quoted camelCase (`"slotId"`, not `slot_id`) (§10.1)

### Seed (§7, §10.1, §20)

- [ ] Zero placeholder content: real Dhaka addresses, realistic prices, genuine descriptions (content from Design)
- [ ] Demo accounts: player, turf manager, admin, with credentials that match the frontend demo buttons
- [ ] Venues with weekly schedules, price bands and generated slots
- [ ] The single `GLOBAL` chat room row (created once, never re-created)
- [ ] Trait list (Epic 10)
- [ ] Default position weights (every row sums to 1.00; ⚠️ GK pending, index open question 5)
- [ ] Default `rating_settings`: attribute/overall 40–100, self-rating cap 95, 10 endorsers above 95, strength 10 / weakness −25, 5 per side, 2-year window
- [ ] Seed runs cleanly on an empty database (Testing has a test for this)

---

## Phase 1 — Core

- [ ] A new migration for every schema change from feature work, generated and committed (CI fails on drift)
- [ ] ⚠️ Venue detail fields (rules, dimensions, lighting quality) if they're added (index open question 7)
- [ ] Review query plans for the hot paths: Explore search/filter/sort, availability grid, hold-expiry sweep, match sweep, chat 200-message delete
