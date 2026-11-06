# Payments & Booking Integrity — To-do

**Covers:** the bookings module in `apps/api`, gateway adapters (SSLCommerz, Stripe, GeoIP), refunds, deposits, booking approval
**PRD:** §1.1, §6 (all), §10.1 (money, timezone, indexes), §11.8, §11.11
**Scope:** Phase 0 + Phase 1. The transactional outbox and the BullMQ jobs (`slot-hold-expiry`, `booking-approval-expiry`, `refund-retry`) are Phase 2. Phase 1 uses `@nestjs/schedule` sweeps instead.
**Needs first:** Backend Phase 0 (bootstrap, envelope, `Clock`), Database (`booking_contracts`, `booking_active_slot`)
**Hands off to:** Backend Teams (team creation on confirm), Frontend (checkout UI), Testing (fakes)

[← Back to index](../../Todo.md)

---

## Phase 0 — Foundation

- [ ] `SslcommerzClient`, `StripeClient` and `GeoIpLookup` as injectable providers, so tests can override them (§14.3)
- [ ] MaxMind GeoLite2-Country `.mmdb` committed under `apps/api/assets/` (§15)
- [ ] `money.rules.ts`: integer BDT everywhere. SSLCommerz gets `amount.toFixed(2)`, Stripe gets `amount * 100`. Coming back: `Math.round(Number(total_amount))` for an IPN, `amount_received / 100` for Stripe (§10.1)
- [ ] Sandbox credentials read from config: SSLCommerz store ID and password, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`

---

## Phase 1 — Core

### Rules (pure, unit-tested)

- [ ] `bookings/booking-state.rules.ts`: every allowed status transition, everything else rejected (§6.4)
- [ ] `bookings/refund.rules.ts` (§6.4):
  - [ ] ≥ 6 h before kickoff: full refund minus the gateway fee
  - [ ] < 6 h: no refund, a 6-hour cooldown and an admin alert
  - [ ] manager cancels: full refund
  - [ ] platform fault: full refund including the fee
- [ ] Hold window: a payment validated at 14 m 59 s confirms; at 15 m 00 s it's late (§6.2)
- [ ] Deposit: `ceil(amount × pct / 100)`; no deposit option at 100 % (§6.6)
- [ ] Approval deadline: payment + 9 h, or kickoff if that's sooner (§6.7)
- [ ] Gateway detection: BD with no international flag → SSLCommerz; non-BD or a Stripe preference → Stripe; an explicit override wins (§6.5)
- [ ] Every time check uses server UTC `now()`, never client time (§10.1)

### Atomic claim (§6.2)

- [ ] `POST /bookings` (verified player): inside one `db.transaction()`, a conditional `UPDATE` moves the slot `AVAILABLE` → `HELD` with `holdExpiresAt = now() + 15 min`, only `WHERE lifecycle = 'AVAILABLE' AND "startsAt" > now()`, and `.returning()` gives back the price and start time
- [ ] Create the `HELD` contract only when exactly one row came back, copying `amount` and `kickoffTimestamp`. Otherwise return 409
- [ ] No read-then-write anywhere on this path, and no database lock held while the player is paying

### Checkout (§6.1, §6.5, §6.6)

- [ ] `POST /bookings/:id/detect-gateway`: GeoIP on `req.ip` plus the user's `gateways` preference. An explicit `preferredGateway` override is stored on the contract only, not on the profile
- [ ] `POST /bookings/:id/checkout`: sets `paymentOption` and `onlineAmount` (deposit or full). Gateways only ever receive `onlineAmount`
  - [ ] SSLCommerz: create the `PENDING` transaction, call initiate with `total_amount` as a decimal string, return `GatewayPageURL`
  - [ ] Stripe: `paymentIntents.create` with the amount in paisa, `currency: 'bdt'`, `metadata.bookingId` and `idempotencyKey: bookingId`; return `clientSecret`
- [ ] The success, fail and cancel redirect URLs never confirm anything on their own

### SSLCommerz IPN (§6.1, §6.3, §11.8)

- [ ] `POST /bookings/ipn`: public, form-encoded, so every value arrives as a string
- [ ] Re-validate through the validation API with `val_id`. Only `VALID` / `VALIDATED` counts, and the amount must equal `onlineAmount`
- [ ] Insert the idempotency key `tran_id + status` in the same transaction as the state change. A duplicate returns the stored response with `200`
- [ ] Confirm only while `holdExpiresAt > now()`:
  - [ ] contract → `CONFIRMED`, or `AWAITING_APPROVAL` when auto-approval is off
  - [ ] `paymentStatus` → `PAID` or `DEPOSIT_PAID`; slot → `BOOKED`
  - [ ] store `sslTranId` and `sslBankTranId`
  - [ ] create the team (when confirmed) and send notifications
- [ ] Never answer a duplicate with an error status, because the gateway would retry forever

### Stripe webhook (§6.5, §11.11)

- [ ] `POST /stripe/webhook`: verify with `stripe.webhooks.constructEvent(rawBody, sig, secret)` using `@RawBody()`. Never `JSON.stringify(req.body)`
- [ ] `payment_intent.succeeded`: idempotency key `stripe:{paymentIntentId}:succeeded`; same confirm path as the IPN; store `stripePaymentIntentId`
- [ ] `payment_intent.payment_failed`: `paymentStatus` → `UNPAID`, slot → `AVAILABLE`
- [ ] `charge.refunded`: completes a refund-gated cancellation

### Hold expiry and late payments (§6.2)

- [ ] Phase 1 sweep: cancel expired holds, return the slot to `AVAILABLE`, cancel any Stripe Payment Intent
- [ ] A payment validated after its window never confirms. Refund it in full (the platform absorbs the fee), send `REFUND_UPDATE`, raise `LATE_PAYMENT_REFUND`

### Cancellation and refunds (§6.4)

- [ ] `PATCH /bookings/:id/cancel` (booker or venue manager). A manager can cancel up to 1 h before kickoff (§5.7)
- [ ] Refund-gated state machine: `REFUND_PENDING` → SSLCommerz refund API (`sslBankTranId`) or `stripe.refunds.create`. On success → `CANCELLED`, slot released, player notified
- [ ] On refund failure: booking stays `REFUND_PENDING`, the slot stays locked and unsellable, and a `REFUND_FAILURE` alert goes to the Dispute Center
- [ ] Guard: refuse a manager cancel while `paymentStatus` is `PAID` or `DEPOSIT_PAID` and `refundStatus ≠ SUCCEEDED`
- [ ] Refund `onlineAmount` only
- [ ] Cancelling dissolves the team (through Backend Teams) and notifies its members
- [ ] ⚠️ Phase 1 retry path for failed refunds. The automatic `refund-retry` job is Phase 2 (index open question 4)

### Deposits and approval (§6.6, §6.7)

- [ ] Deposit terms are copied onto the contract, so changing the venue setting affects new checkouts only
- [ ] With auto-approval off, a validated payment leads to:
  - [ ] booking → `AWAITING_APPROVAL`; slot → `BOOKED`; no team yet
  - [ ] `approvalDeadlineAt` set
  - [ ] `BOOKING_AWAITING_APPROVAL` sent to the manager
- [ ] `PATCH /bookings/:id/approval`: approve → `CONFIRMED` + team; reject → full refund through the refund gate; 422 after the deadline
- [ ] The hold-expiry sweep also enforces the approval deadline: an unanswered booking gets a full refund
- [ ] `PATCH /bookings/:id/balance`: optional `balanceCollectedAt`, only on the manager's own venue

### Reads and manager tools (§5.7, §11.8)

- [ ] `GET /bookings` scoped by role; `GET /bookings/:id` (booker, venue manager, admin); `DELETE /bookings/:id` (admin, soft)
- [ ] `GET /bookings/export`: CSV (`text/csv`, outside the envelope) with date, slot, booker, amount, online amount, balance due and whether it was received, gateway, payment status and refund status
- [ ] `POST /bookings/:id/report`: `USER_REPORT` alert against the captain or the whole team
- [ ] Bookings inside a date closure (handed over by Backend) go through this cancel path. Closing a date never silently cancels a paid booking
