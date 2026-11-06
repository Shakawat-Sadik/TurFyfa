# Turfifa — To-do Index

The work in [Turfifa-PRD.md](Turfifa-PRD.md), split by engineering skill. Each skill has its own folder under [skills/](skills/) with a `Todo.md`.

**Scope:** Phase 0 (Foundation) and Phase 1 (Core, up to the launch line) from PRD §15. Phase 2–3 `[EXTENSION]` work is left out on purpose: the PRD says not to start Phase 2 until Phase 1 is deployed and launched.

**Conventions:** `- [ ]` open, `- [x]` done. ⚠️ marks a task blocked on one of the open questions below. `§` numbers point into the PRD.

## Skills

| Skill | List | Owns |
| --- | --- | --- |
| DevOps & Infrastructure | [skills/devops/Todo.md](skills/devops/Todo.md) | Monorepo, environments, CI, hosting, deploys, launch checklist |
| Database | [skills/database/Todo.md](skills/database/Todo.md) | `packages/db`: Drizzle schema, indexes, migrations, seed |
| Backend | [skills/backend/Todo.md](skills/backend/Todo.md) | `apps/api` (everything except bookings/payments) and `packages/contracts` |
| Payments & Booking Integrity | [skills/payments/Todo.md](skills/payments/Todo.md) | Bookings module, atomic claim, SSLCommerz, Stripe, refunds, deposits, approval |
| Frontend | [skills/frontend/Todo.md](skills/frontend/Todo.md) | `apps/web`: routes, data layer, forms, dashboards, chat drawer |
| Design System & Content | [skills/design/Todo.md](skills/design/Todo.md) | Tokens, layout rules, chart theming, component specs, real copy |
| Testing & QA | [skills/testing/Todo.md](skills/testing/Todo.md) | Test harness and every `[REQUIRED]` suite in §14 |

## Order of work

Phase 0 runs in order. Phase 1 runs in parallel once Phase 0 is done.

1. **DevOps:** monorepo, then move the existing Next.js app into `apps/web`.
2. **Database:** schema, first migration, seed.
3. **Backend:** NestJS bootstrap, envelope, `packages/contracts`. **Testing** builds the harness and CI jobs at the same time.
4. **Phase 1:** Backend, Payments, Frontend and Design build feature by feature. Testing writes each feature's tests alongside it, not afterwards (§14).
5. **Launch:** DevOps deploys and works through the §20 launch checklist.

Cross-skill handoffs most likely to block someone:

- **Payments → Backend:** the payment-confirm transaction creates the Team and its captain membership, so the Teams service must expose a method that runs inside the caller's transaction.
- **Backend → Payments:** a date closure returns the paid bookings inside the range, and each one goes through the refund-gated cancel.
- **Backend → Frontend:** forms need the `packages/contracts` schemas before they can use `zodResolver`.
- **Backend → Testing:** component tests need contract fixtures (`packages/contracts/fixtures/`) for MSW, and integration tests need `bootstrap.ts` to export `appOptions` and `configureApp`.
- **Design → Database:** the seed needs real Dhaka venue content.

## Open questions and PRD conflicts

Decide these before the affected work starts:

1. **tRPC phase.** §15 lists "REST + tRPC" in Phase 1, but §11.1 and §11.14 tag tRPC `[EXTENSION]`. The lists keep it in Phase 1 (following §15) and mark it ⚠️.
2. **`refresh_tokens` table.** It sits under "EXTENSION TABLES" in §10, but Epic 1's refresh-token rotation is `[REQUIRED]`. The lists build it in Phase 1.
3. **`idempotency_keys` table.** §6.3 is `[EXTENSION]`, but the Phase 1 Stripe webhook (§6.5) and the required integration tests (§14.6) depend on it. The lists build it in Phase 1. Only the outbox stays in Phase 2.
4. **Failed refunds in Phase 1.** The automatic `refund-retry` job is Phase 2. In Phase 1 a failed refund stays `REFUND_PENDING` with an `AdminAlert`, but no endpoint lets an admin retry it. Either add a manual retry or accept the gap.
5. **GK position weights** are still "pending" (Epic 10), so a goalkeeper's position rating can't be calculated yet.
6. **Endpoints the features need but §11 doesn't define:**
   - landing-page live counters (§5.3)
   - the player's private spend chart (§5.6)
   - the manager's 12-month revenue chart (§5.7)
   - club ownership transfer (§7.1)
7. **Venue detail fields.** §5.2 shows venue rules, dimensions and lighting quality, but `field_venues` has no columns for them.
8. **`docs/Backend_design_Preplans.md`** is called the binding backend spec at the top of the PRD, but the file isn't in the repo.
9. **Stack in `docs/ToAsk.md`** (Prisma, GraphQL, BetterAuth, Socket.IO) differs from the PRD (Drizzle, REST/tRPC, hand-rolled JWT, Go realtime). These lists follow the PRD.

## Later (Phase 2–3)

Not covered yet. Likely new skill folders when that work starts:

- `realtime`: Go + Fiber gateway, Redis Streams, gRPC, WebSocket chat and slot board
- `workers`: BullMQ, Bull Board, transactional outbox, outbound webhooks
- `observability`: OpenTelemetry, Prometheus, Grafana, Pino, Sentry

Playwright E2E would join `testing`, and Google OAuth, Redis caching and VS matches would join `backend`.
