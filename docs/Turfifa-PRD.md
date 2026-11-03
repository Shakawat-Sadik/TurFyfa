# Product Requirement Document (PRD)

**Project Name:** Turfifa — Tactical Analytics & Turf Booking Platform

**Author:** Shakawat Sadik (Full-Stack Developer)

**Status:** Approved / Build Spec

**Binding backend spec:** `docs/Backend_design_Preplans.md`

---

## 0. Document Conventions

- **`[REQUIRED]`** — core scope, shipped in Phase 1 (§15).
- **`[EXTENSION]`** — post-launch scope, built in Phases 2–3 (§15).

---

## 1. Technology Stack & Architecture

### 1.1 Architectural Thesis

Turfifa is a Turf football management platform with three properties that shape every decision below:

1. **Inventory is exclusive.** A time slot sells exactly once. Two people clicking "book" in the same second is not an edge case — it is the peak-hour normal case. This makes concurrency control the spine of the system, not a footnote.
2. **Money moves through third parties.** SSLCommerz and Stripe (for international cards) confirm payment asynchronously by webhook. The system must be correct when that webhook arrives twice, arrives late, or never arrives at all.
3. **State is shared and time-sensitive.** A slot going from available to held is information other viewers need _now_, not on their next refresh. An atomic claim places the slot in `HELD` for 15 minutes, locked to the booker's pending transaction, and those 15 minutes are the whole payment window. If validation of a full or deposit payment (§6.6) has not arrived when the window closes, the payment is no longer accepted and the expiry job returns the slot to `AVAILABLE`.

Those three facts justify the queue, the outbox, and the realtime plane respectively. Every architectural choice below traces back to one of them — nothing is here because it looked impressive on a diagram.

### 1.2 Monorepo

**Turborepo + pnpm workspaces**, replacing the earlier two-repository plan.

The reason is concrete: tRPC delivers end-to-end type safety by having the frontend import the backend's `AppRouter` **type**. Across two repositories that means publishing a versioned npm package on every backend change — a publish-install-rebuild cycle on every field rename, in solo development. In one repository it is an import statement, and a renamed Drizzle column surfaces as a red squiggle in a React component before the dev server even restarts.

```text
turfifa/
├── apps/
│   ├── web/         Next.js 16 · React 19 · Tailwind 4 · shadcn/ui
│   ├── api/         NestJS 12 · Express 5 · the control plane
│   ├── worker/      NestJS standalone · BullMQ processors      [EXTENSION]
│   └── realtime/    Go 1.23 + Fiber · the data plane           [EXTENSION]
├── packages/
│   ├── db/          Drizzle schema, migrations, seed
│   ├── contracts/   Zod schemas + domain event payloads
│   ├── proto/       gRPC .proto + generated TS/Go stubs        [EXTENSION]
│   └── config/      shared eslint · tsconfig · prettier
└── docs/
```

A single repository holds both frontend and backend, so one clone gives a contributor the whole system and cross-cutting changes land in one PR.

### 1.3 Frontend — `apps/web`

- **Framework:** Next.js 16 (App Router), React 19, TypeScript strict, Tailwind CSS 4, shadcn/ui on the `radix-nova` preset (§7).
- **Server state: TanStack React Query, exclusively.** Every piece of data that lives in the database is React Query's responsibility — caching, background refetch, invalidation, optimistic updates, retry. No server data is ever copied into a client store, because two copies of the same fact drift.
- **Client state: Zustand.** Only genuinely client-owned state — the in-memory access token, theme, sidebar collapse, notification badge count, socket connection status.
- **Complex local state: Redux Toolkit** `[EXTENSION]` — scoped to exactly one feature, the tactical formation planner (§9.3). Drag-and-drop positioning with undo/redo history and time-travel debugging is the textbook case where a reducer-and-action-log model beats a simple store. Applied nowhere else. Using both Zustand and RTK across the same domain would be incoherent; using each where it fits is a design decision worth defending.
- **Forms:** React Hook Form with a Zod resolver, using the _same_ schema object `apps/api` validates against.
- **Charts:** Recharts, themed from the `--chart-*` tokens (§8).
- **Animation:** Framer Motion for the hero tactical preview, live-update flashes on the slot board, and dashboard transitions.
- **Realtime:** a WebSocket client to `apps/realtime`, pushing invalidations into React Query rather than maintaining a parallel cache.
- **Payments:** Stripe.js + Stripe Elements for international card collection (card details never touch the server). SSLCommerz redirect handles all domestic methods. Gateway is chosen before the Stripe Element mounts so the wrong SDK is never loaded.

### 1.4 Backend — `apps/api` (NestJS)

- **Runtime:** NestJS 12 on Node.js 24 LTS with the Express adapter (`@nestjs/platform-express`, Express 5), TypeScript 6 strict.
- **Why Express, not Fastify:** the booking path is bound by Postgres round-trips and gateway calls (§13.1), not by framework overhead, so Fastify's throughput advantage would not show up here. Express is Nest's default platform: Express middleware mounts unchanged with `app.use()` — which is how tRPC and Bull Board attach — and Supertest drives it with no adapter setup.
- **Module format:** Nest 12 ships its packages as ESM only, and `apps/api` and `apps/worker` are ESM projects too (`"type": "module"`, `"module": "nodenext"`) — the layout `nest new` scaffolds when ESM is chosen, and the one it pairs with Vitest. That gives the whole monorepo one test runner (§14). Two rules follow from ESM. Relative imports carry the compiled file's `.js` extension. And the module graph stays acyclic: under ESM a class used before its module has finished loading throws a `ReferenceError` instead of arriving as `undefined`, so a circular import that CommonJS tolerated fails at startup. TypeScript is pinned to `^6`, the line Nest 12's CLI and schematics are built on.
- **Database:** PostgreSQL 16 on **Supabase**, used strictly as a Postgres host — not its Auth, not its Storage, not its auto-generated REST API. Auth is hand-rolled JWT, media is Cloudinary, all access is via Drizzle. Supabase's own `auth`/`storage` schemas are untouched; `drizzle-kit` manages only `public` (`schemaFilter`).
- **ORM:** Drizzle ORM (`drizzle-orm` 0.45 + `drizzle-kit` 0.31) over `node-postgres`, owned by `packages/db`. The schema is TypeScript, so there is no codegen step. Stay on the 0.x line until 1.0 leaves beta — 1.0 replaces `relations()` with `defineRelations()`. Dual connection URLs — pooler for queries, direct for migrations.
- **Cache, queues, pub/sub:** Redis (Upstash or Railway). One dependency, three jobs: cache store, BullMQ backing store, and the Redis Streams bus feeding `apps/realtime`.
- **Auth:** `@nestjs/jwt` + bcrypt, refresh-token rotation with reuse detection.
- **API surfaces:** REST at `/api/*` (public, webhook-facing) and tRPC at `/trpc/*` (the app's own authenticated screens). Both are thin transports over one service layer.
- **Payments:** dual-gateway — SSLCommerz (server-validated IPN + refund API, domestic methods) and Stripe (`stripe-node` SDK, Payment Intents, Refunds API, webhook signature verification, international cards). Both gateways share one refund-gated state machine (§6.4); the gateway field on the contract is the only branch point.
- **Media:** Cloudinary signed uploads; the API secret never reaches the browser.

#### HTTP layer

Most of what depends on Express is decided in the bootstrap:

```ts
// apps/api/src/main.ts

import { StandardSchemaValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { AppModule } from "./app.module";
import { toFieldErrors } from "./common/validation";
import { appRouter } from "./trpc/app.router";
import { createContext } from "./trpc/context";

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true, // keep the exact bytes Stripe signed (§6.5)
    routeResolutionStrategy: "specificity", // literal paths register before /:id
    return503OnClosing: true, // while shutting down: new requests get 503, in-flight ones finish
  });

  app.set("trust proxy", 1); // proxy hops in front of the app, so req.ip is the client
  // CORS must be registered before /trpc, which is mounted outside Nest's router (§11.14)
  app.enableCors({ origin: process.env.WEB_ORIGIN, credentials: true });
  app.use("/trpc", createExpressMiddleware({ router: appRouter, createContext }));
  app.setGlobalPrefix("api", { exclude: ["healthz", "readyz"] });
  app.useGlobalPipes(new StandardSchemaValidationPipe({ exceptionFactory: toFieldErrors }));
  app.enableShutdownHooks(); // SIGTERM → app.close() → drain

  await app.listen(process.env.PORT ?? 3000); // Express binds every interface by default
}

void bootstrap();
```

- **Route order.** Express tries routes in the order they were registered, and Nest registers them in declaration order by default. A `@Get(":id")` declared before `@Get("export")` would capture `GET /api/bookings/export`, and `PATCH /api/slots/bulk` would reach the single-slot handler. `routeResolutionStrategy: "specificity"` registers literal segments ahead of parameters, so declaration order stops mattering — the guarantee Fastify's router gave for free.
- **Body parsing.** Nest registers Express's `json` and `urlencoded` parsers. SSLCommerz posts its IPN form-encoded, so every IPN value arrives as a string — hence the `Number()` conversion in §10.1. Stripe's signature check needs the exact bytes Stripe signed, but by the time the handler runs the JSON parser has consumed the stream into `req.body`, and re-serialising that does not reproduce them; `rawBody: true` keeps a copy, read in the handler with `@RawBody()`.
- **Client IP.** The IP-keyed throttle on public forms (§5.5) and the GeoLite2 gateway detection (§6.5) both read `req.ip`. Behind Railway's or Render's proxy that is the proxy's address unless Express trusts it. `trust proxy` must equal the number of proxies in front of the app — confirm it for the host, because a value that is too high lets a client spoof `X-Forwarded-For`.
- **Refresh cookie.** Nest 12 reads and writes cookies itself, so there is no `cookie-parser`. `POST /api/auth/refresh` reads the token with `@Cookies()`; login, refresh, and logout set or clear it with `httpAdapter.setCookie()` / `clearCookie()` from `HttpAdapterHost`, on a `@Res({ passthrough: true })` response. Nest's `maxAge` is in **seconds** — `60 * 60 * 24 * 7` for the 7-day token — not the milliseconds Express's own `res.cookie()` takes, and clearing must pass the same `path` and `domain` the cookie was set with.
- **tRPC.** `/trpc` is mounted with tRPC's Express adapter, outside Nest's router, so Nest's guards, pipes, interceptors, and exception filters never run on it: procedures enforce auth themselves (§11.14), and responses use tRPC's format, not the §11.2 envelope. CORS is enabled explicitly before the mount because Nest's `cors` factory option is applied only at `init()`, which would place it after `/trpc`.
- **Shutdown.** The host sends `SIGTERM` before it stops an instance. `enableShutdownHooks()` turns that into `app.close()`; the Express adapter then stops accepting connections and lets in-flight requests finish, while `return503OnClosing` answers anything new on a kept-alive connection with `503` — which the payment gateways simply redeliver (§6.3). Leave `forceCloseConnections` off: it destroys open sockets, in-flight requests included. Together with `/readyz` (§1.7), this lets a deploy finish requests rather than cut them off.

### 1.5 Realtime — `apps/realtime` (Go + Fiber) `[EXTENSION]`

Go owns the **data plane**: WebSocket connections, room membership, presence, and event fanout. It holds no business logic and never opens a Postgres connection.

The boundary is chosen so Go is _obviously_ the right tool rather than an arbitrary slice of CRUD moved to another language. Holding thousands of mostly-idle connections is a goroutine-per-connection problem, which is precisely what Go's runtime is built for — and because the service owns no domain rules, it can be reasoned about, deployed, and restarted entirely independently.

- **Nest → Go:** asynchronous, over Redis Streams. Consumer groups give at-least-once delivery with replay after a restart.
- **Go → Nest:** gRPC, and only for the two things that genuinely need a synchronous typed reply — resolving a socket's subscription permissions on connect, and fetching a roster snapshot on room join.
- **Auth:** the gateway verifies the access token **locally** using the JWT public key. No network round-trip on connect.

The two services never share a database transaction, and coupling runs one direction only.

### 1.6 Type Safety Chain

The property this project is built to demonstrate: **one definition per shape, verified by the compiler at every layer.**

```text
  packages/db/src/schema.ts
        │  $inferSelect / $inferInsert  (no codegen)
        ▼
  Inferred row types ── consumed by ──► apps/api service layer
        │                                      │
        │                                      │  procedures return
        ▼                                      ▼
  packages/contracts/  ──────────────►  tRPC AppRouter type
   Zod schemas                                 │
   (input validation)                          │  import type
        │                                      ▼
        ├──► @Body({ schema })    (REST input)  apps/web
        ├──► .input()             (tRPC input)  useQuery / useMutation
        └──► zodResolver          (RHF, browser)  fully typed, zero codegen
```

Rename `baseStandardPrice` in the schema and the build breaks in the React component that renders it. That is the whole point, and it is why the monorepo and tRPC decisions are load-bearing rather than decorative.

### 1.7 Observability `[EXTENSION]`

- **Tracing:** OpenTelemetry SDK in both NestJS and Go, exporting OTLP to Grafana Tempo. Context propagates browser → Next → Nest → BullMQ job → Redis Stream → Go, so one booking renders as one trace.
- **Metrics:** Prometheus. RED metrics (rate, errors, duration) on the booking path, plus queue depth, job failure rate, and WebSocket connection count.
- **Logging:** Pino, structured JSON, with a correlation ID injected by middleware and carried through every layer.
- **Errors:** Sentry on both frontend and backend.
- **Health:** `@nestjs/terminus` — `/healthz` (process alive) and `/readyz` (Postgres and Redis reachable), distinguished so a rolling deploy does not route traffic to an instance that cannot serve it. Terminus 12 ships no Drizzle indicator and has removed the old `HealthIndicator` base class, so the Postgres check is a small custom indicator built on `HealthIndicatorService`.

### 1.8 Hosting

| Service          | Platform                            |
| ---------------- | ----------------------------------- |
| `apps/web`       | Vercel                              |
| `apps/api`       | Railway / Render                    |
| `apps/worker`    | Railway / Render — separate process |
| `apps/realtime`  | Railway / Render — separate process |
| PostgreSQL       | Supabase                            |
| Redis            | Upstash / Railway                   |
| Traces & metrics | Grafana Cloud (free tier)           |

---

## 2. Project Overview & Objectives

Turfifa is a production-grade, full-stack platform serving amateur football, futsal, and 6v6 turf communities. It does two jobs at once: it is a **booking marketplace** connecting players to local venues, and it is an **RPG-style competitive layer** — player attribute ratings, contract-based matchmaking, squad formation, and post-match endorsements — that turns one-off pickup games into a persistent competitive record.

The second half is what separates it from a generic booking app. Anyone can list a venue and take a payment. Turfifa also tracks who actually showed up, how they played, and whether their self-reported rating survives contact with their teammates' opinions.

### Primary Objectives

- **Role-based execution** — strict RBAC across Player (buyer), Turf Manager (seller), and System Admin, enforced server-side and mirrored client-side only for UX.
- **Discovery and booking** — search, filter, and book by surface type, location, price, availability, and automated time-of-day classification.
- **Booking integrity** — a slot sells exactly once, under concurrency, with payment and refund rules gating every state transition.
- **Fair matchmaking** — reliability enforced through short-notice drop-out penalties and automatic admin escalation.
- **Verified match records** — captains report results, teammates vote to accept them, and only accepted results move player stats. Unverified results add only as +1 to "Played for fun", visible but do not affect the ratings.
- **Dynamic inventory yield** — managers set a weekly schedule once, the slot calendar fills itself, and prices, promos, and closures are edited inline.
- **Data-driven dashboards** — Recharts visualisations for booking habits, seasonal spend, revenue curves, and match performance. Managers can see which hours are dead, which slots are selling, and which promos are working. Also, they can export their booking history to a CSV for offline accounting. Flexibility with optional webhooks to get notification in their own systems of bookings, cancellations, and refunds.
- **End-to-end type safety** — one schema definition, verified by the compiler from Postgres column to React prop.
- **Operational visibility** `[EXTENSION]` — the system explains itself under load through traces, metrics, and a queue dashboard.

---

## 3. Target Audience & Core Personas

**The Player / Scouter (buyer).** Books turf slots, sets an operational status, hosts games as a "Scouter," joins open teams, and rates teammates on concrete performance metrics. Cares about: is this pitch free on Friday at 8pm, and is this squad at my level?

**The Turf Manager (seller).** Manages venue profiles, automates pricing schedules, and monitors business growth through multi-variable analytics. Cares about: which hours are dead, what should I discount, and did that booking actually get paid?

**The System Admin.** Oversees platform health, resolves short-notice drop-out disputes, handles attribute-rating adjustment requests, and freezes or bans bad actors. Cares about: what is broken, who is abusing the system, and which refunds are stuck?

---

## 4. Epic & Feature Specifications

### Epic 1: Identity, Registration & Onboarding `[REQUIRED]`

- **Role-based registration** — built with shadcn/ui form primitives, validated by the Zod schema shared with the server. Role selection (Player / Turf Manager) branches the onboarding flow.
  - _Preferred payment vectors:_ multi-select over bKash, Nagad, Upay, Others. Checking "Others" reveals a free-text field. Actual routing happens inside SSLCommerz's hosted checkout, so this is stored as a **display preference**, not a payment router.
  - _Base position array:_ select 1–3 positions from ST, CF, LW, RW, LM, RM, CAM, CM, CDM, CB, LB, RB, GK. The profile orders best 3 of them by rating (Epic 10), and the player can lock one as their preferred position.

- **Locked parameter rating system.** Players define six baseline attributes at registration: Attack (ATT), Passing (PAS), Strength/Stamina (STA), Speed (SPE), Technical/Dribbling (TEC), Defense (DEF).
  - _Gatekeeper range rule:_ self-assigned values are capped at **40–95**. From then on, teammates' endorsements move the numbers (Epic 10), and an attribute can rise above 95 only when at least **10 different players** have rated it above 95 in matches actually played.
  - _Modification prevention:_ the player can change their self-ratings as often as they like until they receive their first endorsement; from then on the values freeze. A later attempt returns an explicit warning directing the user to file an admin adjustment dispute. Server-side, `PATCH /api/players/:id` rejects any write to `PlayerAttribute.selfRating` once an endorsement exists, and `PlayerAttribute.value` is never client-writable — the freeze is enforced in the service, not just hidden in the UI.

- **Demo access utility** — one-click "Demo Player," "Demo Manager," and "Demo Admin" buttons that auto-fill seeded credentials, so anyone can evaluate all three role classes in under a minute (seeded/staging environments only).

- **JWT auth** — registration bcrypt-hashes at cost 12; login issues a 15-minute access token (response body, held in Zustand memory) plus a 7-day refresh token (`httpOnly` cookie, hashed row in `refresh_tokens`). Rotation with reuse detection: replaying a used refresh token revokes the whole family and raises an `AdminAlert`.

- **Email verification & password reset** — custom, no third-party auth library. Both issue single-use time-boxed tokens (SHA-256 stored, never plaintext) delivered by Resend. Unverified accounts can browse `/explore` but cannot book, host, or apply — enforced by `EmailVerifiedGuard`.

- **Google OAuth with account linking** `[EXTENSION]` — signing in with Google using an email that already has a password account **links** the identity to the existing `User` rather than silently creating a duplicate. Account linking is the part of OAuth that is actually interesting and the part most tutorials skip.

### Epic 2: Contractual Matchmaking & The Scouting Engine `[REQUIRED]`

- **Tri-state status lifecycle** — players switch between Idle ⚪, Organizing 🔵, and Interested to Play 🟢. Status auto-reverts to Idle when the active window expires (a delayed BullMQ job in Phase 2; a periodic sweep in Phase 1).

- **The Difficulty Sorting Ladder** — search Organizing players filtered by a computed overall-rating tier:

  | Tier            | Range    |
  | --------------- | -------- |
  | Superstar       | 96–100   |
  | Legend          | 90–95    |
  | Elite           | 85–89    |
  | Pro             | 80–84    |
  | Semi-Pro        | 75–79    |
  | Home Buddies    | 70–74    |
  | Playing for Fun | below 70 |

  **Superstar** sits above Legend and is reachable only through endorsements, since self-assigned attributes cap at 95 (Epic 1). It has one rank per point — **Gold** (96), **Gold II** (97), **Titan** (98), **Titan II** (99), **Champion** (100) — shown together with the tier, e.g. "Superstar Gold II".

- **Booking vs. joining — two separate records.** The player who pays for a slot is the **booker**; their `BookingContract` is the purchase, and only one can be active per slot (§6.2). Everyone else joins through the booking's `Team`. A player's commitment to a match is their accepted `TeamMembership` — members pay nothing on the platform, and cost-splitting is out of scope.
  If a booker cancels, the team dissolves and all members are notified.
  If a member withdraws, the captain is notified and the member will be subject to the withdrawal cooldown (§2.3).

- **Team / squad formation** — every confirmed booking creates exactly one `Team`, with the booker as **captain**, capped at a format-derived roster size (12 for 6v6 including subs). A solo booking still gets a team (a roster of one), so the roster, captain, and match log (Epic 9) always exist. The captain switches on **recruiting** to list the team on the Difficulty Ladder; players send a join request, and the captain or a vice-captain accepts or declines from the **Offers & Requests Matrix**. Captains can also directly offer a place to a specific player, bypassing the open queue. Accepted members feed the navbar Match hub roster (§9.2) and the match log.

- **Vice-captains (VC)** — the captain may elect up to **2 VCs** from the team's roster and can change them until kickoff. A VC can:
  - accept or decline join requests, so the team still fills up when the captain is inactive;
  - submit or resubmit the match result in place of the captain (Epic 9).

  Sending direct offers, electing VCs, and cancelling the booking stay captain-only.

- **One match per day through requests** — a player may have pending join requests to several teams at once. When one is accepted (or the player accepts a captain's offer), every other pending request and offer of theirs for a match on the **same day** becomes `INVALIDATED` in the same transaction.The `INVALIDATED` requests will be removed automatically. While on a roster for a day, the player cannot send or accept another request or offer for that day. "Day" is the slot's business day in Asia/Dhaka (`slotDate`, Epic 3). Two captains accepting the same player at the same moment is caught by a partial unique index on `team_memberships ("playerId", "matchDate") WHERE role <> 'CAPTAIN'` (§10.1). Invalidated requests are not revived if the player later withdraws. The rule governs joining only; it does not stop a booker from booking more than one slot in a day.

- **Withdrawal cooldowns & short-notice penalties.**
  - Withdrawing from a team (removing one's `TeamMembership`) triggers an immediate **6-hour global application cooldown** on that account.
  - _Late pull-out:_ withdrawing within **2 hours** of kickoff dispatches an automated `LATE_PULL_OUT` ticket to the admin alert stream, flagging the user for review. This is what gives the penalty teeth — the cooldown alone is cheap.
  - The roster freezes at kickoff: nobody can withdraw or be added after that.
  - The captain cannot withdraw — they cancel the booking instead, which follows the refund rules in §6.4. A cancelled booking dissolves its team and notifies the members; no cooldown applies to them, since the cancellation was not their doing.

### Epic 3: High-Yield Slot Engine & Booking Workflows `[REQUIRED]`

- **Venue profile creation** — an authenticated Turf Manager creates a field profile: title, short and full descriptions, location, surface type, supported formats, amenities, and Cloudinary image references. This seeds the slot engine. Strict rule: no Lorem Ipsum — real Dhaka addresses, realistic prices, genuine descriptions.

- **Weekly schedule wizard** — the manager describes the venue's week once and never generates slots by hand. The wizard runs right after venue creation and can be reopened at `/manager/turfs/:id/schedule`:
  1. **Hours** — slot length (e.g. 60, 90, or 120 minutes) and opening hours for each weekday. A "Same every day" toggle covers the common case. A day can have more than one opening window (e.g. Friday 07:00–12:30 and 14:00–02:00, closed for Jummah), and a closing time earlier than the opening time means the venue closes after midnight.
  2. **Price bands** — the day starts split into the four standard bands (Morning, Afternoon, Evening, Night, timed as in the classification table below), each with one price. The manager can rename, rewrite time, split, merge, or add bands — e.g. a "Prime time" band from 18:00 to 22:00 at a higher price — and give any band an optional weekend price for Friday and Saturday. Bands cannot overlap and must cover every opening hour; the wizard flags gaps. A slot takes the price of the band its start time falls in, unless a special price applies (below).
  3. **Preview** — a one-week grid of the slots the schedule produces, each showing its band and price. Clicking a cell switches it off by splitting that day's opening window. Confirming saves the schedule and fills the calendar.

Each opening window yields:

$$\text{Slots per window} = \left\lfloor \frac{\text{Closing Time} - \text{Opening Time}}{\text{Slot Duration}} \right\rfloor$$

When the division is not exact (07:00–23:00 in 90-minute slots is 10.67), the preview shows the whole slots and the leftover — "10 slots · 40 min unused" — instead of rounding silently.

- **Rolling slot calendar** — the manager decides how far ahead the calendar runs, with two settings they can change at any time:
  - **Days generated** — how many days ahead real, dated `SlotConfiguration` rows exist (default 20). The manager can prepare these days — special prices, blocks — before players see them.
  - **Days shown** — how many of those days players can see and book (by default all of them; never more than the days generated).

  A daily job tops the calendar up to the generated horizon. A slot belongs to the business day whose opening window produced it, so slots running past midnight stay on that day's grid. After the first fill each run adds about one day per venue — roughly 10–20 rows — so slot creation never blocks a request and no bulk-generation job exists. Raising the horizon fills the new days straight away; lowering it removes the available slots beyond it. Phase 1 runs the job as an `@nestjs/schedule` cron at 00:05 Asia/Dhaka; Phase 2 moves it to a BullMQ repeatable job (`slot-horizon-extend`, Epic 5). A partial unique index on `("fieldId", "startsAt")` makes it idempotent, so running it twice cannot create duplicate slots (§10.1).

- **Schedule edits apply forward only** — saving a changed schedule replaces the future slots in the horizon that are still `AVAILABLE` and were not edited by hand. `HELD`, `BOOKED`, and hand-edited slots are kept, and the generator never creates a new slot that overlaps one it kept. A booked slot's price never changes, because the amount is copied onto the `BookingContract` at claim time (§6.2).

- **Special prices** — in the calendar, the manager selects one or more slots and sets a special price for **one date**, a **date range**, or **always**. The most specific price wins: one date beats a date range, a date range beats always, and always beats the band price; between two rules of the same kind, the newer one wins. Saving or removing a special price reprices the matching future slots that are still available. A promo price is shown on top of whichever price applies.

- **Date closures** — The venue's manager decides when the turf is closed; admins has the ability to close dates as well. "Close dates" closes a single day or a range (Eid, maintenance). Available slots in the range are removed and the job skips those dates; reopening rebuilds them. Held and booked slots are left alone: any booking inside the range is listed for the manager, and each one goes through the refund-gated cancellation in §6.4 — closing a date never silently cancels a paid booking.

- **Off days in red** — closed dates and weekdays with no opening hours show in red (the `--destructive` token) on the manager's calendar and on the players' availability grid.

- **Automated time-type classification** — each slot is tagged from its start time using fixed windows that are the same at every venue. This is what players filter by on `/explore` and the venue page. A manager's price bands set prices only and never change a slot's time type, so "Evening" means the same thing everywhere:

  | Type      | Window        |
  | --------- | ------------- |
  | Morning   | 05:00 – 11:59 |
  | Afternoon | 12:00 – 16:59 |
  | Evening   | 17:00 – 19:59 |
  | Night     | 20:00 – 04:59 |

- **Slot calendar** — `/manager/turfs/:id/slots` is a week view (days × times), restricted to the owning manager and admins. Click a cell to block it or give it a special price; drag-select cells to set a special or promo price or block them in bulk; click an empty time to add a one-off slot outside the schedule (e.g. a late tournament slot). Every hand edit sets `isOverridden`, so later schedule edits leave that slot alone. A held or booked slot is locked: the manager cannot change its price, block it, or delete it. Mutations are optimistic through React Query and roll back on server rejection.

- **Promotional strikethrough engine** — when a promo price is set, the UI renders the base price struck through in `text-muted-foreground` alongside the active `text-primary` discount. Token-driven, so it holds in dark mode.

- **Deposits** — the manager sets the minimum share of the price a player must pay online to book: from 100% (full payment, the default) down to whatever floor they choose. The rest is paid at the venue. Details in §6.6.

- **Booking approval** — auto-approval is on by default, so a paid booking confirms at once. A manager, who turns it off, approves or rejects each paid booking within 9 hours; a rejection or no answer refunds the player in full. Details in §6.7.

- **Booking integrity** — a slot sells exactly once. Concurrency, hold window, and payment mechanics in §6.

### Epic 4: Live Availability & Presence `[EXTENSION]`

The problem this solves is real, not decorative: at peak hours multiple people browse the same venue's Friday-evening grid simultaneously. Without push, the first one to click wins and everyone else gets a `409` on a slot their screen still shows as green. That is a bad experience caused by stale state, and polling every few seconds to paper over it wastes requests while still being wrong between ticks.

- **Live slot board** — when a slot moves to `HELD` or `BOOKED`, every client viewing that venue sees it flip within a second, with a brief Framer Motion highlight so the change is noticed rather than silently applied.
- **Presence** — "4 people are viewing this venue," and on high-demand slots "2 people are looking at this time." Genuine booking-urgency signal, and the natural demo of a presence-tracking hub.
- **Match hub** — the confirmed roster and live kickoff countdown update without a refresh as teammates accept.
- **Notification badge** — server-pushed, replacing polling.
- **Mechanism** — Nest writes a domain event to the outbox in the same transaction as the state change; the relay publishes it to a Redis Stream; the Go gateway consumes it and fans it out to the room. Clients translate the push into a React Query invalidation rather than patching a second cache.

### Epic 5: Background Job System `[EXTENSION]`

Turfifa already generates work that has no business happening inside a request/response cycle. BullMQ makes that explicit.

| Job                   | Trigger                       | Why it cannot be inline                                                                                    |
| --------------------- | ----------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `slot-hold-expiry`    | delayed 15 min on claim       | Must fire even if the user closes the tab — otherwise abandoned checkouts strand inventory                 |
| `booking-approval-expiry` | delayed 9 h on payment (auto-approval off) | Refunds a paid booking the manager never answered (§6.7)                                   |
| `cooldown-release`    | delayed 6h on cancellation    | Nothing is listening 6 hours later                                                                         |
| `status-auto-idle`    | delayed to window expiry      | Same                                                                                                       |
| `refund-retry`        | on SSLCommerz refund failure  | Needs exponential backoff; a dead-letter queue routes exhausted retries to the admin dispute desk          |
| `slot-horizon-extend` | repeating, daily 00:05 Dhaka  | Nobody makes a request at midnight, but each venue's rolling calendar still has to advance                 |
| `match-complete`      | delayed to slot end time      | Logs the match and asks for the result even when nobody is online (Epic 9)                                 |
| `match-vote-close`    | delayed 24h / 72h on submit   | Tallies the vote the moment its window closes                                                              |
| `match-result-expire` | delayed 7 days on window open | Discards the result when nobody with access submitted in time                                              |
| `rating-recompute`    | daily, and on settings change | Endorsements age out of the 2-year window with nothing to trigger it; a weight change touches every player |
| `notification-fanout` | domain event                  | Fanning out to a full roster shouldn't slow the captain's response                                         |
| `match-reminder`      | scheduled T-24h and T-2h      | Scheduled work by definition                                                                               |
| `outbox-relay`        | repeating, every second       | Publishes committed events to Redis Streams                                                                |
| `email-dispatch`      | any transactional email       | An SMTP timeout must never fail a registration                                                             |

**Bull Board** mounts at `/admin/queues`, admin-guarded — job state, retry counts, and failure reasons visible rather than inferred from logs. It is wired in with `@bull-board/nestjs` and the `@bull-board/express` adapter — Express middleware outside Nest's router — so `RolesGuard` never runs on it; the admin check goes in the module's `middleware` option instead.

### Epic 6: Outbound Webhooks `[EXTENSION]`

Turf managers frequently run their own booking sheet or POS. Rather than asking them to poll, Turfifa becomes a webhook _provider_:

- Managers register endpoint URLs and subscribe to events (`booking.confirmed`, `booking.cancelled`, `refund.completed`, `slot.released`).
- Deliveries are signed **HMAC-SHA256** over the raw body with a per-subscription secret, sent as `X-Turfifa-Signature` alongside `X-Turfifa-Timestamp`. Receivers verify the signature and reject timestamps outside a 5-minute window, which is what makes replay attacks fail.
- Failures retry with exponential backoff (1m, 5m, 30m, 2h, 12h). Consecutive failures past a threshold auto-disable the subscription and notify the manager.
- Every attempt is logged with status code, response body excerpt, and duration, viewable in the manager dashboard.

This pairs with the _inbound_ SSLCommerz IPN so both directions of the webhook pattern are implemented — receiving one correctly and delivering one reliably are different skills.

### Epic 7: Player Clubs `[REQUIRED]`

Clubs are a **persistent social and identity layer** — a clan-style group that a player belongs to independent of any individual match or booking. Booking remains individual; clubs own no financial role. The motivation is community continuity: players who regularly play together should have a shared identity, a shared chat room, and a shared public profile that outlasts any single session.

#### 7.1 Club Structure & Roles

- **One club per player.** A player must leave their current club before creating or joining another. This keeps identity unambiguous — a player's club tag is a single affiliation, not a list.
- **Maximum roster size: 30 members** (including the owner). Chosen to be large enough for a real community but small enough that membership carries weight.
- **Three roles:**

  | Role                      | Permissions                                                                                         |
  | ------------------------- | --------------------------------------------------------------------------------------------------- |
  | **Owner**                 | Full control: edit club profile, invite, kick, promote/demote, disband, transfer ownership          |
  | **Club Admin** (co-admin) | Invite members, kick non-admin members, post messages on behalf of the club in DMs to turf managers |
  | **Member**                | Participate in club chat, visible on the club profile roster                                        |

- **Transfer & disband:** The owner can transfer ownership to any Club Admin. Disbanding the club soft-deletes the `Club` record and removes all `ClubMembership` rows (hard delete, as they are join records — §10 schema note).

#### 7.2 Club Profile

Each club has a public-facing profile page at `/clubs/:id`:

```text
+---------------------------------------------------------------+
| [CLUB EMBLEM / INITIALS AVATAR]    Club Name  [TAG]          |
| Description (max 200 chars)                                   |
| Founded: <date>  ·  Members: <n>/30  ·  Avg. Rating: <n>     |
|                                                               |
| [ROSTER TABLE]  Name · Position · Overall · Role · Joined    |
+---------------------------------------------------------------+
```

- **Club tag:** 3–5 uppercase letters, unique platform-wide, editable once after creation. Displayed in brackets beside the name everywhere a club is referenced (e.g., `[DHKF]`).
- **Average overall rating:** derived from the mean of all current members' `overallRating` values. Recomputed on membership change; not stored — computed at query time and cached for 60 seconds.
- **Privacy setting:** controls discoverability and join mechanics:

  | Setting               | Browse               | Join                               |
  | --------------------- | -------------------- | ---------------------------------- |
  | Open                  | Public on `/clubs`   | Any player can send a join request |
  | Invite Only (default) | Public on `/clubs`   | Only via invite from owner/admin   |
  | Closed                | Hidden from `/clubs` | No new members                     |

#### 7.3 Invite & Join Flow

**Invite path (Invite Only / Open):**

1. Owner or Club Admin opens the invite modal. Searches players by **display name (fuzzy, minimum 3 chars)** or **exact user ID**.
2. Search results exclude: current club members, players already in another club, players with a pending invite from this club.
3. Sending an invite creates a `ClubInvite` row and dispatches a `Notification` of type `CLUB_INVITE` to the target player.
4. The target player sees the invite in their notification feed with Accept / Decline. Pending invites **expire after 48 hours** (a `ClubInviteExpiry` BullMQ delayed job in Phase 2; a scheduled DB sweep in Phase 1).
5. On accept: a `ClubMembership` row is created, the `ClubInvite` is marked `ACCEPTED`, and the new member is added to the club's private chat room.

**Join request path (Open clubs only):**

1. A player viewing a public Open club can click "Request to Join."
2. Creates a `ClubInvite` row with `direction: REQUESTED`.
3. Owner and Club Admins see the request in `/clubs/:id/manage` under a "Requests" tab. Accept/Decline works identically to the invite path, from the other side.

**Kick:** Owner/Admin selects a member from the roster in `/clubs/:id/manage`. Kicks remove the `ClubMembership` row (hard delete — it is a join record). The kicked player is also removed from the club chat room's `ChatRoomMember` row.

#### 7.4 Club Routes

Added to the route map (§5.1):

- **`/clubs`** — public browse: search by name or tag, filter by privacy (Open only), sort by avg. rating or member count.
- **`/clubs/:id`** — public club profile.
- **`/clubs/:id/manage`** — owner/admin panel (roster, pending invites/requests, club settings). Protected: `ClubAdmin` or `Owner` role required.
- **`/clubs/create`** — club creation form. Player-only, redirect if already in a club.

#### 7.5 Free Tier Note

No additional paid infrastructure. Club data is plain Postgres rows. Invite expiry in Phase 1 runs as a scheduled DB sweep (a `cron` task inside NestJS `@nestjs/schedule`, no BullMQ needed). The club chat room is created automatically when the club is created (`ChatRoom` row, type `CLUB`) and requires no separate provisioning.

---

### Epic 8: Messaging & Chat System `[REQUIRED]`

Three distinct communication surfaces, unified under a **right-hand side drawer** triggered by a persistent chat icon in the navbar. The drawer has three tabs: **🌐 Global**, **🏰 Club**, **💬 Messages**. Unread counts badge each tab independently. The Club tab is hidden when the logged-in user has no club membership.

#### 8.1 Global Chat Room

A single platform-wide live feed.

- **Who can post:** Admins and Players. Turf Managers are **read-only** — they see all messages but the message input is replaced with a muted label "You can receive messages via Direct Messages."
- **Rolling 200-message buffer.** The buffer is enforced server-side: when a new message is inserted and the total count for the global room exceeds 200, the oldest row is **hard-deleted** (not soft-deleted — it carries no meaning once purged, and soft-delete would let the count grow unboundedly). The client always fetches the latest 200 on open; no pagination, no history before the buffer.
- **Message content:** plain text only, max 500 characters. No attachments, embeds, or reactions in Phase 1.
- **Moderation:** Admins can delete any message. A deleted message's `content` is replaced with `[Message removed by admin]` and `isDeleted` is set `true`. The row is retained so the thread does not develop gaps — readers see a tombstone, not a missing entry.
- **Rate limit:** 1 message per 2 seconds per user, Redis-keyed. Enforced by `@nestjs/throttler`.

#### 8.2 Club Chat Rooms

Each club has a private chat room created automatically when the club is created.

- **Who can post:** all `ClubMembership` members (Owner, Club Admin, Member). Turf Managers or Admins who are invited into the club as members participate fully with no restriction.
- Same **200-message rolling buffer** and hard-delete mechanic as the global room.
- **Moderation:** Owner and Club Admins can delete messages within their club room. Global Admins can delete in any room.
- On member kick or club disband, the member's `ChatRoomMember` row is removed. They lose access immediately.

#### 8.3 Direct Messages (DMs)

One-on-one messaging, primarily for player/club inquiries to turf managers and manager replies.

**Permission matrix:**

| Sender       | Can DM                                                                                                                                   |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Player       | Any Turf Manager                                                                                                                         |
| Club Admin   | Any Turf Manager (can send "on behalf of [Club Name]" by toggling a flag at send time, which prepends a club tag to the message display) |
| Turf Manager | Any Player, any Admin                                                                                                                    |
| Admin        | Anyone                                                                                                                                   |

- Initiating a DM with a turf manager is surfaced on the venue detail page (`/explore/:id` → "Message Manager" button) and in the club management panel.
- **No rolling cap on DMs.** History is retained in full and paginated: 20 messages per load, infinite scroll upward.
- A `Notification` of type `DIRECT_MESSAGE` is created for the recipient on each new DM, incrementing the drawer badge.
- DM threads are listed in the **💬 Messages** tab, ordered by most recent message. Each thread shows: counterpart name, role badge, last message preview (truncated at 60 chars), timestamp.

#### 8.4 "On Behalf Of Club" Flag

When a Club Admin sends a DM to a turf manager with the club flag toggled:

- The message is stored with `onBehalfOfClubId` set to the club's ID.
- The receiving turf manager sees the message attributed as: **"[DHKF] Shakawat Sadik"** — the club tag rendered in the primary token colour before the sender name.
- This is a display convention only. The actual `senderId` is always the individual user; the club tag is a label, not a separate actor.

#### 8.5 Drawer UX

```text
┌─────────────────────────────┐
│  💬 Turfifa Chat         ✕  │
│  [🌐 Global] [🏰 Club] [💬]│
├─────────────────────────────┤
│                             │
│  [message list — scrollable]│
│                             │
├─────────────────────────────┤
│  [input field]   [Send ▶]   │
└─────────────────────────────┘
```

- Drawer opens from the right, overlaying content (not pushing it). Width: 360px on desktop, full-width on mobile (sheet pattern from shadcn/ui `<Sheet side="right">`).
- Message list scrolls independently. New messages auto-scroll to the bottom only if the user is already at the bottom (no forced scroll that interrupts reading).
- Timestamps: relative (e.g. "2 min ago") for messages within the last hour, absolute time for older.
- Turf Manager global tab: message input replaced by a grey info banner — "Post in the global chat is not available for Turf Managers."

#### 8.6 Realtime — Phase Plan

- **Phase 1:** React Query polling. Global room and DM thread list refetch every 5 seconds (`refetchInterval: 5000`). Adequate for launch; no additional infrastructure.
- **Phase 2/3:** WebSocket push via the existing `apps/realtime` Go gateway. New subscription topics: `room:global`, `room:club:{clubId}`, `user:{id}` (for DM notifications). Each push triggers a React Query invalidation for the relevant room, not a direct cache patch — the same pattern as the slot board (§9.4).

#### 8.7 Free Tier Note

Phase 1 chat requires zero additional paid services. Polling is client-driven; the server responds with a standard REST query. No Redis pub/sub, no WebSocket server, no queue worker needed at launch. The 200-message hard-delete rule also keeps Postgres storage flat rather than growing with traffic.

---

### Epic 9: Match Log & Result Verification `[REQUIRED]`

Every booked match leaves a record in each participant's history. The captain reports the result, the other players vote on whether it is true, and only an accepted result moves anyone's stats. It is the same idea as the endorsement gate in Epic 1: a number on a profile has to survive the opinion of the people who were on the pitch.

#### When a match ends

When a confirmed booking's slot end time passes, the `match-complete` job:

1. moves the booking from `CONFIRMED` to `COMPLETED`;
2. creates a `Match` and one `MatchLogEntry` for every player on the roster (the roster froze at kickoff, Epic 2);
3. increments each participant's `matchesPlayed`;
4. notifies the captain and VCs (`MATCH_RESULT_DUE`) that they can submit the result.

Submitting a result is optional. The match is logged either way; without an accepted result it counts under **Played for fun** (below).

#### Who can submit, and until when

The captain and the team's VCs (up to two) can submit, from the match's ledger card or the Match hub (`/match/:teamId`). Each has a personal deadline, and access ends at whichever comes first:

- **7 days** after the submission window opened, or
- the **kickoff of that person's next match** — any later match they are still on the roster for when it kicks off.

> Sadik captains Thursday's match, with Shakkhor and Srishty as VCs. Sadik stays on the roster for Friday's match and plays it, so Sadik's access to Thursday's result ends at Friday's kickoff. Shakkhor and Srishty have not played since Thursday, so each can still submit until their own next kickoff or day 7, whichever comes first.

Access is checked at the moment someone submits, so nothing needs to fire when a person's next match kicks off. The window closes early once nobody with access is left.

#### Verification flow

| Step         | Window                                                              | Who acts                                 | Outcome                                                                                                              |
| ------------ | ------------------------------------------------------------------- | ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Submission   | 7 days or next kickoff, per person                                  | Captain or a VC                          | Scoreline, plus each participant's goals, assists, and star-player pick. Participants are emailed and asked to vote. |
| Vote         | 24 hours from submission                                            | Every participant except the submitter   | **Accepted** if nobody votes, or if upvotes are at least 60% of the votes cast. Otherwise **disputed**.              |
| Resubmission | 7 days or next kickoff, per person, counted from the dispute notice | Captain or a VC                          | One resubmission only. Votes reset, and participants are emailed again.                                              |
| Re-vote      | 72 hours from resubmission                                          | Every participant except the resubmitter | **Accepted** on the same rule. Otherwise **discarded**.                                                              |

```text
  match ends ─► AWAITING_RESULT ───── nobody submits in time ──────────► DISCARDED
                      │ submit
                      ▼
                VOTING (24h) ──────── ≥ 60% up, or no votes ───────────► ACCEPTED
                      │ < 60% up
                      ▼
           AWAITING_RESUBMISSION ──── nobody resubmits in time ────────► DISCARDED
                      │ resubmit
                      ▼
               REVOTING (72h) ─────── ≥ 60% up, or no votes ───────────► ACCEPTED
                      │ < 60% up
                      └────────────────────────────────────────────────► DISCARDED
```

The longest path from the end of a match to a final verdict is 7 + 1 + 7 + 3 = **18 days**.

- **Votes** — one per participant per submission, changeable until the window closes. The 60% counts votes cast, not the roster: 3 up and 2 down is accepted; a single down vote and nothing else is disputed.
- **Disputed** — the captain and VCs are told: _"Looks like your update for this match wasn't agreeable to some of your fellas. Please resubmit the result and ask your mates to vote again."_
- **Discarded** — the captain and VCs get an apology notification saying the result will not count. The submitted result is hard-deleted; the match stays in every participant's history under Played for fun.
- **Accepted** — final and no longer editable. In the same transaction, each participant's `verifiedMatches`, `goals`, `assists`, and `accumulatedStars` are incremented from the accepted result, and only the accepted submission is kept.
- **Endorsements** open only after a result is accepted: every participant may then endorse any other participant of that match (Epic 10).

Every step also creates an in-app `Notification`. The vote-request emails are a deliberate exception to the in-app-only rule in §5.9; they go through Resend, which Epic 1 already uses for verification and password-reset mail.

#### The match log

Each player's history — the **Gameweeks Ledger** at `/dashboard/ledger`, also shown on the profile — has one card per match:

```text
+---------------------------------------------------------------+
| <Date> · <Turf name>                                     [C]  |
| <Team name, if any> · 6vs6 · <Difficulty tier>                |
| Captain: <Captain name>          Result: <Scoreline, if any>  |
+---------------------------------------------------------------+
```

- **Difficulty tier** — the Difficulty Sorting Ladder tier (Epic 2) of the team's average overall rating when the match was logged.
- **"C" label** — on the card of the player who captained that match.
- **Two groups** — matches with an accepted result, and **Played for fun** for everything else. A match still waiting for a result or votes sits in Played for fun with a "Result pending" badge until it is accepted.
- **Played for fun count** — the profile shows `matchesPlayed − verifiedMatches`. A match without an accepted result adds +1 there and changes no stats or ratings.
- **Snapshots** — date, turf name, team name, captain name, format, and average rating are copied onto the `Match` when it is logged, so a card reads the same after a venue is renamed or deleted.
- **Rate the turf** — while a match at a venue is in the player's history, its card (and the venue page) shows a **Rate the turf** button. One review per player per venue, editable. Once the last match there is pruned, the button goes and the review stays, read-only until they play there again.
- **Endorse** — once the result is accepted, the card shows an **Endorse** button for each teammate the player has not yet endorsed for that match (Epic 10).

#### History limit and pinning

- A player's history keeps their **20 most recent** matches.
- A player can **pin up to 5** matches. Pinned matches do not count toward the 20 and keep all their data until unpinned.
- An unpinned match rejoins the most-recent list and is pruned if it falls outside the 20.
- Pruning runs when a new match is logged for the player and when they unpin. A match whose result is still in progress is never pruned.
- Pruning removes only that player's `MatchLogEntry`. Career totals on `PlayerProfile` are stored counters, so pruning old history never lowers them. When a match has no entries left, it is hard-deleted along with its result rows.

#### VS matches `[EXTENSION]`

Planned for Phase 2. A **home** team (the team of the booking) plays an **away** team (a team that found the match and came to play it). Each card shows **H** or **A** in its right corner for the player's side, and each side's captain gets **C**. Phase 1 already stores `Match.homeTeamId` with a nullable `awayTeamId` and links every log entry to its team, so Phase 2 adds data rather than reshaping tables. The one schema change it needs is making `Team.bookingContractId` optional, because an away team has no booking.

#### Free Tier Note

Phase 1 needs no new infrastructure. A single `@nestjs/schedule` sweep every 5 minutes completes finished bookings, closes vote windows, and closes expired submission windows; Phase 2 replaces it with delayed BullMQ jobs (Epic 5). Votes are Postgres rows, and the emails use the Resend account Epic 1 already needs.

---

### Epic 10: Endorsements & Player Ratings `[REQUIRED]`

A player's rating starts as their own claim (Epic 1) and moves only when teammates who shared a pitch with them say otherwise. Endorsing is optional.

#### Who can endorse, and when

Once a match result is accepted (Epic 9), every participant may endorse any other participant of that match — once per teammate per match, with no captain nomination. Participants get an `ENDORSEMENT_REQUEST` notification, and the **Endorse** button stays on the match's ledger card for as long as the match is in the endorser's history.

#### The endorsement form

1. **Overall rating** — a slider linked to a number box: moving one updates the other. Whole numbers from 40 to 100; anything outside snaps to 40 or 100.
2. **Six attributes** — Attack, Passing, Stamina, Speed, Technique, Defense, each a slider linked to a number box with the same range. Setting the overall fills all six with that number. The endorser then adjusts them, and the overall is recalculated from the six with the weights of the player's displayed position, rounded to the nearest whole number.
3. **Strengths and weaknesses** — the endorser picks traits from the list into Strengths or Weaknesses. Each pick becomes a removable tag and the trait fades smoothly out of the list, so one endorsement cannot mark a trait both ways; removing the tag puts the trait back.
4. **Comment** — optional. Visible to the player and the public only after an admin approves it.
5. **Anonymous or public** — anonymous hides the endorser's name from the player and the public; admins can always see it.

The numbers count as soon as the endorsement is submitted; only the comment waits for moderation.

Worked example — a striker endorsed with Attack 97, Passing 92, Stamina 90, Speed 82, Technique 100, Defense 60:

$$97 \times .50 + 92 \times .05 + 90 \times .10 + 82 \times .15 + 100 \times .18 + 60 \times .02 = 93.6 \rightarrow 94$$

#### How a player's rating is calculated

- **Each attribute** on the profile is the average of the counted endorsements of that attribute from the last **2 years**, with the player's self-rating counted as their first endorsement (it comes from the player, not a teammate, and freezes when the first real endorsement arrives — Epic 1). Adding a new endorsement value _E_ to an average _Aₚ_ of _Nₚ_ endorsements gives:

$$\text{New rating} = \frac{A_p \times N_p + E}{N_p + 1}$$

"Counted" means it comes from an accepted match and has not been removed by an admin. Endorsements older than 2 years drop out of the average, and so does the self-rating once it is 2 years old — unless nothing newer exists, in which case the self-rating stands.

- **Above 95** — an attribute can rise above 95 only when at least **10 different players** have rated it above 95 within the window; until then it is capped at 95. This is the way into the Superstar tier (Epic 2).
- **Position ratings** — the player's attributes weighted per position (table below), rounded to the nearest whole number. The profile lists the player's positions by rating, best first. The player can **lock** one position as their preferred one; it then stays first whatever the numbers say.
- **Overall rating** — the rating at the position shown first. Tiers, the Difficulty Ladder, club averages, and match-log difficulty all use this number.
- **Strengths and weaknesses** — each trait has a **trait score**: the counted endorsements that tick it as a strength minus those that tick it as a weakness. A trait shows as a strength at a score of **10** or more and as a weakness at **−25** or less; a single score cannot pass both thresholds, so a strength never shows as a weakness. The profile shows at most the **5** highest-scoring strengths and the **5** lowest-scoring weaknesses. A tie for the last place goes to the trait with more ticks on that side — strength ticks for a strength, weakness ticks for a weakness — and then to alphabetical order.
- **When it recalculates** — on every new or removed endorsement, when an admin changes a setting or weight, and in a daily sweep that drops endorsements past the 2-year mark.

#### Position weights (defaults)

| Position | ATT | PAS | STA | SPE | TEC | DEF | Sum     |
| -------- | --- | --- | --- | --- | --- | --- | ------- |
| ST       | .50 | .05 | .10 | .15 | .18 | .02 | 1.00    |
| CF       | .35 | .12 | .10 | .15 | .25 | .03 | 1.00    |
| LW / RW  | .27 | .10 | .10 | .25 | .25 | .03 | 1.00    |
| LM / RM  | .20 | .30 | .10 | .15 | .20 | .05 | 1.00    |
| CAM      | .25 | .35 | .07 | .05 | .25 | .03 | 1.00    |
| CM       | .10 | .35 | .20 | .05 | .20 | .10 | 1.00    |
| CDM      | .05 | .25 | .25 | .05 | .10 | .30 | 1.00    |
| CB       | .02 | .15 | .25 | .02 | .01 | .55 | 1.00    |
| LB / RB  | .05 | .20 | .15 | .20 | .05 | .35 | 1.00    |
| GK       | —   | —   | —   | —   | —   | —   | pending |

Every row must sum to 1.00; otherwise filling all six attributes from the overall would not give the same overall back. The GK formula is still open — it will be based on goalkeeping-specific parameters.

#### Traits

The list is seeded with: Finishing, Passing, Playmaking, Long balls, Long shots, Physique, Technique, Speed, High Pressing, Press Resistance, Interception, Ground duel, Aerial duels, Free Kick, Throw-ins, Penalty, One-on-One (GK), Long Shot Saving, Run outs (GK – Sweeper Keeping), Throwing. New traits are added by an admin; a retired trait leaves the form but keeps its history.

#### Admin rating settings

From the admin dashboard, an admin can change:

- the position weights (each position must sum to 1.00);
- the minimum and maximum for each attribute and for the overall (default 40–100);
- the self-rating cap (95) and the number of players needed to rate above it (10);
- the trait-score thresholds (strength 10, weakness −25) and how many traits show on each side (5);
- the averaging window (2 years);
- the trait list.

Changes apply from the next calculation, and every affected player is recalculated.

#### Free Tier Note

Nothing new to run: endorsements are Postgres rows, a new endorsement recalculates its player in the same request, and the daily 2-year sweep runs on `@nestjs/schedule` in Phase 1 (`rating-recompute`, Epic 5, in Phase 2).

---

## 5. Route-by-Route Blueprint & Dashboards

### 5.1 Route Map

**Public (logged out)** — `/` · `/explore` · `/explore/:id` · `/about` · `/contact` · `/login` · `/register` · `/privacy` · `/terms` · `/clubs` · `/clubs/:id`

**Player (logged in)** — `/dashboard` · `/dashboard/bookings` · `/dashboard/matrix` · `/dashboard/ledger` · `/profile` · `/match/:teamId` · `/clubs/create` · `/clubs/:id/manage`

**Turf Manager** — `/manager` · `/manager/turfs/add` · `/manager/turfs/manage` · `/manager/turfs/:id/schedule` · `/manager/turfs/:id/slots` · `/manager/bookings` · `/manager/webhooks` `[EXTENSION]`

**Admin** — `/admin` · `/admin/users` · `/admin/alerts` · `/admin/venues` · `/admin/queues` `[EXTENSION]` · `/admin/webhooks` `[EXTENSION]`

**Chat drawer** — not a route; a persistent `<Sheet side="right">` overlay accessible from any page via the navbar chat icon. Contains global, club, and DM tabs (§8.5).

Navbar shows a minimum of 3 routes logged out and 5+ logged in.

### 5.2 Public Layer

- **`/` (Home)** — the 7 mandatory sections below.
- **`/about`** — platform mission, how the marketplace works, the story behind Turfifa. Zero placeholder copy.
- **`/contact`** — contact form (name, email, message) plus real support email, phone, city, and social links, sharing a source of truth with the footer.
- **`/explore` (Core Finder Engine)**
  - _Search:_ debounced query across venue titles, descriptions, and locations.
  - _Filtering (minimum two simultaneous fields):_ surface type, price range, rating, and automated `timeType`. Filter state lives in the URL query string, so a filtered view is shareable and survives a refresh — and Server Components can render it directly.
  - _Sorting & pagination:_ price ascending, rating descending, or newest, with cursor-based pagination.
  - _Responsive grid:_ 4 columns desktop, 2 tablet, 1 mobile.
  - _Skeleton loader:_ dimensionally exact shimmer cards matching the real grid, so there is no layout shift on data arrival.
- **`/explore/:id` (Details)**
  - _Media reel_ — Cloudinary-hosted carousel.
  - _Overview_ — long-form description, venue rules, amenities, location.
  - _Key specifications_ — dimensions, optimal player count, lighting quality, pricing structure.
  - _Availability grid_ — slots by day and time type for the days the manager shows, with off days in red (Epic 3), live-updating in Phase 3.
  - _Review aggregator_ — Recharts rating distribution alongside individual reviews. Only players who have played there can review — the **Rate the turf** button (Epic 9).

### 5.3 The 7 Mandatory Landing Sections `[REQUIRED]`

1. **Hero** — 60–70vh maximum, strong headline, booking CTA, and an interactive 6v6 tactical miniature preview.
2. **Live usage metrics** — real counters for active bookings, registered teams, and vetted venues. Real aggregates from the database, cached for 60 seconds — not hardcoded numbers.
3. **Featured turfs** — top-rated pitches with quick-view indicators.
4. **How it works** — Search → Select Formation → Reserve Slot.
5. **Tactical module preview** — the 6v6 pitch planner available to registered captains.
6. **Verified testimonials** — statements from local league captains.
7. **Newsletter + FAQ** — email capture beside a shadcn Accordion covering platform rules.

### 5.4 Global Footer `[REQUIRED]`

Present on every route, with **zero `#` placeholder links**: site map (Home, Explore, About, Contact, plus role-relevant dashboard links when logged in), contact block (support email, phone, city — same source as `/contact`), social links opening in new tabs, and legal links to `/privacy` and `/terms` that resolve to real pages.

### 5.5 Error, Empty & Abuse States `[REQUIRED]`

- **404** — custom `not-found.tsx` on the token theme, with CTAs back to `/` and `/explore`.
- **500** — route-level `error.tsx` boundaries on `/explore`, `/explore/:id`, and every dashboard, offering retry rather than a blank crash.
- **Empty states** — every list that can legitimately be empty (filtered Explore results, My Bookings, Manage Inventories, Offers & Requests, Gameweeks Ledger, admin queues) ships a designed empty state: icon, one line of real copy, and a relevant CTA. A bare "No data" string violates the no-placeholder-content rule.
- **Rate limiting** — public unauthenticated writes (`/contact`, newsletter) IP-keyed at 5/hour; authenticated writes (booking, join requests, reviews) per-user. Redis-backed via `@nestjs/throttler`, so limits hold across multiple instances rather than resetting per process.

### 5.6 Player Dashboard

1. **My Bookings** — timeline of the latest 20 reservations, confirmed or awaiting venue approval (§6.7), with payment status, any balance due at the venue (§6.6), and cancellation windows.
2. **Offers & Requests Matrix**
   - _Join filter:_ requests sent to Scouters (_Requested_) and invites received (_Offer_). Requests invalidated because the player joined another match that day stay visible, greyed out, with that reason.
   - _Scout filter:_ offers extended to target players (_Offered_) and the applicant queue for hosted matches (_Interested_). VCs see the applicant queue for every team they are VC of.
3. **Gameweeks Ledger** — the player's match log (Epic 9): up to 20 recent matches plus up to 5 pinned, split into accepted results and **Played for fun**, in muted low-opacity styling. Captains and VCs submit results here, participants vote here, and once a result is accepted participants endorse each other (Epic 10) and rate the turf.
4. **Spend analytics** — monthly expenditure area chart.
5. **My Club** — a dashboard card showing the player's current club (name, tag, member count, role badge). Links to the club profile and, for Owner/Club Admin, the club management panel. If the player has no club, the card shows an empty state: "You're not in a club yet" with a CTA to browse `/clubs` or create one.

### 5.7 Turf Manager Dashboard

- **Business analytics grid** — a rolling 12-month high-low line/area chart plotting peak revenue potential against off-peak promotional floors.
- **Incoming requests queue** — paid bookings awaiting approval when auto-approval is off (§6.7). Sortable, with modals summarising player details, comments, and payment status, Approve / Reject actions, and the time left before the automatic refund.
- **Confirmed bookings table** — live operational view allowing modification or cancellation up to 1 hour before kickoff. For deposit bookings, the manager can optionally mark the at-venue balance received (§6.6). **Cancellation is refund-gated:** a paid booking cannot be cancelled until an SSLCommerz refund clears (§6.4). Until then the slot stays locked and cannot be resold.
- **Slot calendar** — week view with inline edits, bulk price/promo/block, one-off slots, and date closures, built from the weekly schedule (Epic 3).
- **Report a team or captain** — from any of their venue's bookings, the manager can report the captain or the whole team to the admins. The report lands in the Dispute Center as a `USER_REPORT` alert (§5.8).
- **Booking export** — download booking history for a date range as CSV (date, slot, booker, amount, amount paid online, balance due at the venue and whether it was marked received, gateway, payment and refund status) for offline accounting.
- **Webhook settings** `[EXTENSION]` — endpoint registration, event subscriptions, delivery log, and a test-fire button.

### 5.8 Admin Dashboard

- **Global auditing feed** — freeze, limit, or remove abusive users and fraudulent venues. Because auth is stateless JWT rather than server-side sessions, revocation works through a per-request check: `JwtAuthGuard` verifies the token **and** loads the user's current `accountStatus` from Postgres on every protected call, rejecting `403` immediately. Moderation takes effect on the offender's very next request. `POST /api/auth/refresh` performs the same check, so a frozen user cannot mint new access tokens at all.
- **Dispute center** — short-notice cancellation alerts, attribute adjustment requests, failed refunds, and refresh-token reuse detections, all reading from `AdminAlert`.
- **Platform metrics** — GMV, booking volume, active users, cancellation rate.
- **Rating settings** — position weights, attribute and overall ranges, thresholds, the averaging window, and the trait list (Epic 10).
- **Comment moderation** — endorsement comments waiting for approval; approve or reject them, or remove an abusive endorsement entirely, which drops it from every rating.
- **Queue dashboard** `[EXTENSION]` — Bull Board at `/admin/queues`.

### 5.9 Notifications

In-app only for MVP — the `[Match 🔔]` navbar badge and dashboard toasts. Email and push notifications are out of scope for the MVP, with one exception: match-result vote requests are also emailed to participants (Epic 9), through the Resend integration auth email already uses. `Notification` rows are created server-side whenever a booking is confirmed, cancelled, or refunded; a join request, offer, club invite, or direct message arrives; a match result is due, needs votes, or reaches a verdict; or an endorsement is requested. Phase 1 fetches them via React Query with a polling interval; Phase 3 replaces polling with a server push over WebSocket.

---

## 6. Payments, Refunds & Booking Integrity

This section is the engineering core of the project. It is worth reading closely — most of what makes Turfifa more than a CRUD app lives here.

### 6.1 Payment Flow (SSLCommerz)

1. **Initiate** — checkout creates a `PENDING` transaction and calls SSLCommerz's initiate endpoint with `total_amount` as a decimal string in whole Taka — the deposit or the full price, whichever the player chose (`booking.onlineAmount.toFixed(2)`, e.g. ৳500 → `"500.00"`, §6.6) — receiving a `GatewayPageURL`. The player is redirected to the hosted payment page (cards, bKash, Nagad, Rocket, Upay, internet banking).
2. **Validate server-side** — the browser redirect to the success URL is **never trusted on its own**. Anyone can navigate to a success URL. Confirmation happens only when SSLCommerz's **IPN** reaches the server _and_ the transaction is independently re-validated through the validation API using `val_id`. Only a `VALID`/`VALIDATED` response, arriving while the hold is still live (§6.2), flips the booking to `CONFIRMED` — or to `AWAITING_APPROVAL` when the venue has auto-approval off (§6.7) — with `paymentStatus` `PAID`, or `DEPOSIT_PAID` for a deposit (§6.6).
3. **Persist** — `tran_id` and `bank_tran_id` are stored on the `BookingContract` for later refund calls.

### 6.2 Anti–Double-Sell

A slot must never sell twice. Three independent layers, each catching what the previous one misses:

- **Atomic claim.** Booking creation runs in a `db.transaction()` that conditionally updates `SlotConfiguration.lifecycle` from `AVAILABLE` to `HELD` with the expected state — and `startsAt > now()` — in the `WHERE` clause, and creates the `BookingContract` only if that update affected exactly one row. `.returning()` on the update hands back the slot's current price and start time in the same statement, and the contract copies them, so later price edits never change a held or booked contract. The loser of a race gets an empty array back and is rejected with `409`. There is no read-then-write gap for two requests to slip through.
- **Database guarantee.** A partial unique index on `booking_contracts ("slotId") WHERE status IN ('HELD','AWAITING_APPROVAL','CONFIRMED')` makes a second active booking on one slot impossible even under an application-logic bug. Declared in the Drizzle schema with `uniqueIndex().where()`, so `drizzle-kit` writes it into the generated migration (§10.1). This layer exists precisely because the first layer is code, and code has bugs.
- **Hold window.** The claim puts the slot in `HELD` for **15 minutes, and no more** — the whole payment window. The hold is a logical lock: `lifecycle = 'HELD'` and `holdExpiresAt` on the slot row, tied to the booker's pending contract. No database row lock or transaction stays open while the player is on the payment page; holding one across 15 minutes of someone's time would tie up a database connection per checkout and stall every other writer that touches the row. The atomic claim above already stops anyone else from taking a held slot. Confirmation is a conditional update too, and succeeds only while `holdExpiresAt > now()`.
  - **Window closes** — the expiry job cancels the contract, returns the slot to `AVAILABLE` (unlocking it for everyone), and, for Stripe, cancels the Payment Intent (`stripe.paymentIntents.cancel`) so the payment can no longer complete. Abandoned checkouts never strand inventory.
  - **Paid in time** — once a full or deposit payment (§6.6) is validated inside the window, the slot becomes `BOOKED` and stays locked to the booker, who captains its team (Epic 2), until the booking completes or is cancelled through §6.4. The booking is confirmed at once, or waits for the manager's approval when the venue has auto-approval off (§6.7).
  - **Paid too late** — a gateway can still take money after the window closes: an SSLCommerz session left open on its hosted page, or a Stripe payment that succeeds in the instant before its Payment Intent is cancelled. That payment is validated as usual but never confirms the booking. It is refunded in full automatically, with the gateway fee absorbed by the platform; the player gets a `REFUND_UPDATE` notification, and a `LATE_PAYMENT_REFUND` `AdminAlert` records it. A refund that fails follows the refund-retry path in §6.4.

### 6.3 Idempotency & The Transactional Outbox `[EXTENSION]`

Webhooks are delivered **at least once**. SSLCommerz can and will send the same IPN twice — on network retry, on their side timing out after we already committed. Handled naively, a duplicate IPN double-confirms a booking or double-credits a refund.

**Inbound idempotency.** Every IPN is keyed by `tran_id + status`. The handler inserts into an `idempotency_keys` table with a unique constraint _inside the same transaction_ as the state change. A duplicate hits the constraint, the transaction rolls back, and the endpoint returns the original stored response with `200`. Returning `200` matters: an error status makes the gateway retry forever.

**Outbound consistency — the dual-write problem.** Confirming a booking means writing to Postgres _and_ publishing an event. Doing both directly creates a failure window: if the process dies between commit and publish, the booking is confirmed but nobody is ever told. The transactional outbox closes it:

```text
  ┌─ single Postgres transaction ──────────────────────┐
  │  UPDATE booking_contracts SET status = 'CONFIRMED' │
  │  UPDATE slot_configurations SET lifecycle='BOOKED' │
  │  INSERT INTO outbox_events (type, payload)         │
  └────────────────────────────────────────────────────┘
                          │  commits atomically
                          ▼
              outbox-relay (BullMQ, ~1s)
                          │
                          ▼
              Redis Stream ──► apps/realtime ──► WebSocket clients
                           └─► notification-fanout job
                           └─► outbound webhook delivery
```

The event is committed with the state change or not at all. The relay may publish a message twice after a crash — which is fine, because consumers are idempotent by design. **At-least-once delivery plus idempotent consumers** is the standard, correct trade; exactly-once delivery is not a thing you can buy.

### 6.4 Refund Policy & Refund-Gated Cancellation

Refund rules mirror the 2-hour late-pull-out threshold, so cancellation semantics stay consistent platform-wide:

| Scenario                           | Outcome                                                            |
| ---------------------------------- | ------------------------------------------------------------------ |
| Booker cancels ≥ 6h before kickoff | Full refund minus the non-refundable gateway processing fee        |
| Booker cancels < 6h before kickoff | No refund, plus a 6-hour cooldown and an admin alert               |
| Turf Manager cancels (any time)    | Always a full refund — the manager is at fault                     |
| Platform / venue fault             | Full refund including the processing fee, absorbed by the platform |

A team member withdrawing is not a refund event — members pay nothing (Epic 2). Any cancellation of the booking dissolves its team and notifies the members.

**A manager cannot free or resell a paid slot until the player is made whole.** The state machine:

```text
  CONFIRMED + PAID
        │  manager requests cancel
        ▼
  REFUND_PENDING ──► call SSLCommerz refund API (bank_tran_id)
        │
        ├── refund succeeds ──► CANCELLED · slot released · player notified
        │
        └── refund fails ─────► BLOCKED
                                booking stays REFUND_PENDING
                                slot stays locked (NOT resellable)
                                AdminAlert raised → Dispute Center
                                refund-retry job with exponential backoff
```

Refunds cover what the platform collected online — the deposit or the full price (`onlineAmount`, §6.6). A balance already paid at the venue is settled between the player and the venue.

**The guard:** the cancel handler rejects any manager cancellation where `paymentStatus` is `PAID` or `DEPOSIT_PAID` and `refundStatus !== 'SUCCEEDED'`. The slot staying locked on failure is deliberate — releasing it would let the venue resell inventory a player has paid for and not been refunded.

### 6.5 Dual Gateway — Stripe (International Cards) + SSLCommerz (Domestic)

#### Why two gateways

SSLCommerz covers every payment method a Bangladesh-based player needs: local Visa/Mastercard, bKash, Nagad, Rocket, Upay, Dutch-Bangla internet banking. Stripe is added for one specific gap: **international card holders** — players booking from abroad or carrying a card issued outside Bangladesh. SSLCommerz's acquirer may decline foreign-issued cards; Stripe's global acquiring network accepts them natively. The gateways do not overlap in their intended use; the system routes automatically rather than forcing the user to know which to pick.

#### Gateway detection and routing

1. At checkout the backend calls `POST /api/bookings/:id/detect-gateway`. The handler reads the user's IP geolocation (MaxMind GeoLite2, bundled — no external call) and the `gateways` preference stored on the `User` record (set at registration).
2. **Decision rule:**
   - If IP country is `BD` and no international-card preference is flagged → return `SSLCOMMERZ`.
   - If IP country is non-BD, or user has previously chosen Stripe → return `STRIPE`.
3. The frontend receives the gateway recommendation and renders the corresponding checkout UI:
   - `SSLCOMMERZ` → "Pay with local methods" button; click redirects to SSLCommerz hosted page.
   - `STRIPE` → Stripe Elements card input mounts inline; no page redirect.
4. **User override:** a toggle at the bottom of the checkout modal — "Switch to international card / Switch to local payment" — re-calls the endpoint with an explicit `preferredGateway` override and re-renders the UI. The override is stored on the `BookingContract` and not persisted to the user profile (the next checkout detects fresh).

#### Stripe payment flow

1. **Initiate** — `POST /api/bookings/:id/checkout` with `gateway: STRIPE` in the body. Backend creates a Stripe Payment Intent (`stripe.paymentIntents.create`) with `amount = booking.onlineAmount * 100` (the deposit or the full price, §6.6) (Stripe takes the smallest currency unit as an integer — BDT is a two-decimal currency, so ৳500 → `50000` paisa), `currency: 'bdt'`, `metadata: { bookingId }`, and `idempotencyKey: bookingId`. Returns `{ clientSecret }` to the frontend.
2. **Collect & confirm** — Stripe Elements card input collects PAN, expiry, CVC. Frontend calls `stripe.confirmCardPayment(clientSecret)`. No card data ever reaches the server.
3. **Webhook confirmation** — Stripe delivers `payment_intent.succeeded` to `POST /api/stripe/webhook`. The handler:
   - Verifies the Stripe-Signature header with `stripe.webhooks.constructEvent(rawBody, sig, STRIPE_WEBHOOK_SECRET)`, where `rawBody` is the untouched request body from `@RawBody()` (§1.4) — never `JSON.stringify(req.body)`, which does not reproduce the signed bytes. Rejects any request that fails verification.
   - Looks up the `BookingContract` by `metadata.bookingId`.
   - Inserts into `idempotency_keys` with key `stripe:{paymentIntentId}:succeeded` inside the same transaction as the state change. Duplicate webhook → unique constraint fires → transaction rolls back → handler returns `200` with the cached response (same behaviour as SSLCommerz IPN, §6.3).
   - Flips `BookingContract.status` to `CONFIRMED` (or `AWAITING_APPROVAL`, §6.7) and `paymentStatus` to `PAID` (or `DEPOSIT_PAID`, §6.6), and writes `stripePaymentIntentId`.
4. **Failed payment** — `payment_intent.payment_failed` webhook sets `paymentStatus` back to `UNPAID`, releases the `HELD` slot to `AVAILABLE`.

#### Stripe refund flow

Stripe refunds mirror the SSLCommerz refund-gated state machine (§6.4) exactly — the gateway field is the only branch:

```text
  CONFIRMED + PAID (gateway: STRIPE)
        │  cancel requested
        ▼
  REFUND_PENDING ──► stripe.refunds.create({ payment_intent: stripePaymentIntentId })
        │
        ├── refund succeeds (Stripe webhook: charge.refunded) ──► CANCELLED · slot released
        │
        └── refund fails ─────────────────────────────────────► BLOCKED
                                                                  AdminAlert raised
                                                                  refund-retry job (Phase 2)
```

#### Schema additions

```ts
export const paymentGateway = pgEnum("payment_gateway", ["SSLCOMMERZ", "STRIPE"]);
```

Columns added to `bookingContracts`:

```ts
paymentGateway: paymentGateway(), // set on checkout initiation
stripePaymentIntentId: text(), // stored on Stripe checkout; used for refund
```

#### Free tier note

Stripe charges 2.9 % + $0.30 per successful transaction (no monthly fee, no setup cost). SSLCommerz charges 1.5–2 % depending on method. Both are pay-per-use and incur no cost until a payment actually succeeds — appropriate for free-tier launch with zero upfront infrastructure spend. The MaxMind GeoLite2 database is free and bundled as a binary asset; no API subscription is required.

### 6.6 Deposits — Manager-Set Minimum Payment

A venue can let players book by paying part of the price online and the rest at the venue.

- **Setting.** Each venue has `minDepositPercent`, a whole percentage from 1 to 100. The floor is the manager's decision: they set it in the venue settings, and the platform imposes no minimum of its own. The default, 100, means full payment only.
- **Checkout choice.** When the venue's minimum is below 100, checkout offers two options: pay the deposit, or pay in full. The deposit is `ceil(amount × minDepositPercent / 100)` in whole Taka, rounded up so the venue never receives less than its minimum. The choice is stored as `paymentOption`, and the amount charged through the gateway as `onlineAmount`. Both gateways are sent `onlineAmount`, never `amount` (§10.1).
- **Confirmation.** A validated deposit confirms the booking exactly as a full payment does: inside the hold window only (§6.2), the slot becomes `BOOKED` and locked to the booker, and the team is created. The only difference is `paymentStatus = DEPOSIT_PAID` instead of `PAID`. The IPN or webhook amount is checked against `onlineAmount`.
- **The balance.** `amount − onlineAmount` is paid directly to the venue. Turfifa never charges, tracks, or guarantees it: a manager who enables deposits has agreed to collect the rest from the customer, and once the two parties meet, Turfifa carries no liability for it. My Bookings shows the balance as "৳X due at the venue" for the player's information only. For their own records, the manager _may_ mark a balance received from the confirmed-bookings table (`balanceCollectedAt`). It is optional, and nothing in the booking, the refund, or the match depends on it. A manager with a problem can report the team or its captain (§5.7).
- **Refunds** cover `onlineAmount` only (§6.4).
- **Changing the setting** affects new checkouts only. A contract keeps the deposit terms it was booked with.

### 6.7 Booking Approval

Auto-approval is a venue setting (`autoApproveBookings`), on by default. With it on, a validated payment confirms the booking at once (§6.1). With it off, the manager vets each booking after the player has paid:

1. **Pay** — the player pays the deposit or the full price inside the 15-minute window, exactly as with auto-approval on (§6.2).
2. **Wait** — the validated payment moves the booking to `AWAITING_APPROVAL` and the slot to `BOOKED`, locked to the booker, so nobody else can claim it. The manager gets a `BOOKING_AWAITING_APPROVAL` notification and the booking appears in their incoming requests queue (§5.7). The player sees "Awaiting venue approval" in My Bookings.
3. **Decide** — the manager approves or rejects within **9 hours** of the payment, or before kickoff if that comes sooner (`approvalDeadlineAt`).
   - **Approve** → `CONFIRMED`. The team is created and the player notified, as for any confirmed booking.
   - **Reject, or no answer by the deadline** → an automatic full refund of `onlineAmount`, as for a manager cancellation (§6.4). The refund-gated state machine applies: the slot stays locked until the refund succeeds, then returns to `AVAILABLE`.

In Phase 1 the deadline is enforced by the same sweep that expires holds; Phase 2 moves it to a delayed `booking-approval-expiry` job (Epic 5). Changing the setting affects new bookings only.

---

## 7. Visual Hierarchy & Design System

### Project & Design-System Setup

- **Package Manager:** pnpm.
- **Shadcn/UI Initialization:** the project and theme are scaffolded via the shared preset:

```bash
pnpm dlx shadcn@latest init --preset b4ZBIWFrk0 --base radix --template next --pointer
pnpm dlx shadcn@latest add --all --overwrite
```

- This installs the Next.js template on the `radix-nova` style (`baseColor: mist`, built on the consolidated `radix-ui` + `@base-ui/react` packages rather than individual `@radix-ui/react-*` packages) and writes the token theme below into `app/globals.css` via a `@theme inline` block that imports `shadcn/tailwind.css`. **Tokens are the single source of truth** — components reference semantic tokens (`bg-primary`, `text-muted-foreground`, `border`, etc.), never hardcoded hex. _(Superseded an earlier draft preset ID, `b4FCPsuZYu` — the token values below are unchanged between the two, only the init command and generated UI primitive layer differ.)_

### Design Tokens (`app/globals.css`)

The palette is OKLCH and theme-aware (light + dark). The primary hue sits in the green band (~128–131°), carrying the synthetic-turf identity from earlier drafts — now expressed as tokens with full dark-mode support, so the old hardcoded emerald/slate hex values are retired in favor of the variables below.

```css
:root {
  --background: oklch(1 0 0);
  --foreground: oklch(0.148 0.004 228.8);
  --card: oklch(1 0 0);
  --card-foreground: oklch(0.148 0.004 228.8);
  --popover: oklch(1 0 0);
  --popover-foreground: oklch(0.148 0.004 228.8);
  --primary: oklch(0.841 0.238 128.85);
  --primary-foreground: oklch(0.405 0.101 131.063);
  --secondary: oklch(0.967 0.001 286.375);
  --secondary-foreground: oklch(0.21 0.006 285.885);
  --muted: oklch(0.963 0.002 197.1);
  --muted-foreground: oklch(0.56 0.021 213.5);
  --accent: oklch(0.963 0.002 197.1);
  --accent-foreground: oklch(0.218 0.008 223.9);
  --destructive: oklch(0.577 0.245 27.325);
  --border: oklch(0.925 0.005 214.3);
  --input: oklch(0.925 0.005 214.3);
  --ring: oklch(0.723 0.014 214.4);
  --chart-1: oklch(0.897 0.196 126.665);
  --chart-2: oklch(0.768 0.233 130.85);
  --chart-3: oklch(0.648 0.2 131.684);
  --chart-4: oklch(0.532 0.157 131.589);
  --chart-5: oklch(0.453 0.124 130.933);
  --radius: 0.45rem;
  --sidebar: oklch(0.987 0.002 197.1);
  --sidebar-foreground: oklch(0.148 0.004 228.8);
  --sidebar-primary: oklch(0.648 0.2 131.684);
  --sidebar-primary-foreground: oklch(0.986 0.031 120.757);
  --sidebar-accent: oklch(0.963 0.002 197.1);
  --sidebar-accent-foreground: oklch(0.218 0.008 223.9);
  --sidebar-border: oklch(0.925 0.005 214.3);
  --sidebar-ring: oklch(0.723 0.014 214.4);
}

.dark {
  --background: oklch(0.148 0.004 228.8);
  --foreground: oklch(0.987 0.002 197.1);
  --card: oklch(0.218 0.008 223.9);
  --card-foreground: oklch(0.987 0.002 197.1);
  --popover: oklch(0.218 0.008 223.9);
  --popover-foreground: oklch(0.987 0.002 197.1);
  --primary: oklch(0.768 0.233 130.85);
  --primary-foreground: oklch(0.405 0.101 131.063);
  --secondary: oklch(0.274 0.006 286.033);
  --secondary-foreground: oklch(0.985 0 0);
  --muted: oklch(0.275 0.011 216.9);
  --muted-foreground: oklch(0.723 0.014 214.4);
  --accent: oklch(0.275 0.011 216.9);
  --accent-foreground: oklch(0.987 0.002 197.1);
  --destructive: oklch(0.704 0.191 22.216);
  --border: oklch(1 0 0 / 10%);
  --input: oklch(1 0 0 / 15%);
  --ring: oklch(0.56 0.021 213.5);
  --chart-1: oklch(0.897 0.196 126.665);
  --chart-2: oklch(0.768 0.233 130.85);
  --chart-3: oklch(0.648 0.2 131.684);
  --chart-4: oklch(0.532 0.157 131.589);
  --chart-5: oklch(0.453 0.124 130.933);
  --sidebar: oklch(0.218 0.008 223.9);
  --sidebar-foreground: oklch(0.987 0.002 197.1);
  --sidebar-primary: oklch(0.768 0.233 130.85);
  --sidebar-primary-foreground: oklch(0.274 0.072 132.109);
  --sidebar-accent: oklch(0.275 0.011 216.9);
  --sidebar-accent-foreground: oklch(0.987 0.002 197.1);
  --sidebar-border: oklch(1 0 0 / 10%);
  --sidebar-ring: oklch(0.56 0.021 213.5);
}
```

**Token intent map** (how the palette binds to features):

- `--primary` (turf green): CTAs, active/confirmed states, and the live discount price.
- `--background` / `--card` / `--border`: structural surfaces — replaces the retired slate-dark backgrounds.
- `--muted-foreground`: the struck-through _original_ price — replaces the previously hardcoded `text-slate-400` so it holds up in dark mode.
- `--destructive`: cancellations, short-notice penalties, and block/freeze/ban actions.
- `--chart-1 … --chart-5` (green ramp): Recharts series palette (see §8).
- `--sidebar-*`: the dashboard shell for the player / manager / admin navigation.

### Layout Uniformity

- **Card Constraints:** Absolute size consistency across all explore cards; corner radius driven by the token `--radius` — `0.45rem`, as set by the installed `radix-nova` preset. The preset also derives `--radius-sm` through `--radius-4xl` as multiples of `--radius` for consistent scaling across component sizes. Smooth hover transformations.
- **Grid Framework:** Standard 4-column layout on wide screens (`lg:grid-cols-4`), adapting to 2 columns on tablets and 1 column on mobile.
- **Zero Placeholders:** Strict rule prohibiting `Lorem Ipsum` filler text. All entities must use realistic addresses, prices, descriptions, and structural summaries.

---

## 8. Data Analytics & Recharts Mapping

All Recharts series draw from the `--chart-1 … --chart-5` tokens in §7, so charts stay on-brand and theme-aware in both light and dark mode. Every chart family maps to a concrete surface — none exist for decoration:

| Chart                | Surface                | Question it answers                                                                    |
| -------------------- | ---------------------- | -------------------------------------------------------------------------------------- |
| **Radar**            | Profile header         | How is this player's ability distributed across the six attributes?                    |
| **Bar**              | Venue detail           | Which hours are busy? (Players find quiet slots; managers find pricing opportunities.) |
| **Area / Line**      | Manager dashboard      | How is revenue trending across 12 months, peak versus promotional floor?               |
| **Area**             | Player dashboard       | What am I spending on turf per month?                                                  |
| **Bar / aggregator** | `/explore/:id` reviews | How are ratings distributed — is a 4.2 average five 4s or a mix of 5s and 1s?          |
| **Pie / Radar**      | Team analytics         | Which formations and tactical setups get chosen?                                       |

Aggregates are computed server-side in dedicated analytics endpoints (`GET /api/venues/:id/analytics`, `GET /api/players/:id/analytics`), never by shipping raw booking rows to the browser and reducing them in React. Analytics queries are Redis-cached with a 5-minute TTL `[EXTENSION]` and invalidated on the relevant write.

---

## 9. Component-Driven User Interfaces

### 9.1 Player Profile Header

```text
+-------------------------------------------------------------------------+
| [ PROFILE IMAGE ]                                     [ RECHARTS RADAR ]|
| Full Name Text Layout                                 [  CHART DISPLAY ]|
| Height / Weight Metric Strings                        Tracks ATT, PAS,  |
| Stars Counter / Matches Played / Goals / Assists      STA, SPE, TEC, DEF|
| Contact Number Reference Input Line                                     |
|                                                                         |
| -> Primary Position Text Banner (Large Bold Font Size) | Overall Rating |
| -> Secondary Backup Roles (Muted Miniature Text Variants)               |
+-------------------------------------------------------------------------+
```

Positions are listed by rating, best first; a position the player has locked stays first and shows a lock icon (Epic 10). The top 5 strengths and bottom 5 weaknesses by trait score (Epic 10) show as chips under the radar, and approved endorsement comments are listed below the header — anonymous ones without the endorser's name. A Played for fun count sits beside Matches Played (Epic 9).

### 9.2 Global Match Button Utility

When a player's booking is confirmed or they join a team, a `[Match 🔔]` badge renders in the global navbar. It routes to a dedicated hub tracking venue address, slot timing, the confirmed teammate list (with the user's own name highlighted in the primary token colour), and an animated countdown to kickoff.

Phase 1 drives this with a React Query polling interval. Phase 3 replaces polling with a WebSocket subscription `[EXTENSION]` — the countdown becomes genuinely live, and a teammate accepting appears instantly rather than up to a poll-interval late.

### 9.3 Tactical Formation Planner `[EXTENSION]`

A drag-and-drop 6v6 pitch where captains position their confirmed roster, save named formations, and step backward and forward through changes.

**This is the one feature backed by Redux Toolkit rather than Zustand**, and the reason is specific: undo/redo over a positional state tree is exactly the problem an action log and pure reducers solve well. Every drag is a dispatched action; history is the action list; undo is replay to index _n_. Doing that in a plain mutable store means hand-rolling a history stack and hoping every mutation path remembers to push onto it. Redux DevTools time-travel also makes the feature debuggable in a way no other approach here would be.

Everywhere else in the app, Zustand is the right size for the job. Using both is a deliberate scoping decision, not indecision — and being able to explain _why each one is where it is_ is worth more than picking a side.

### 9.4 Live Slot Board `[EXTENSION]`

The venue availability grid, subscribed to that venue's realtime room. On a push:

- The affected cell transitions to its new state with a brief Framer Motion highlight — a state change the user did not cause should be _noticed_, not silently applied under their cursor.
- The push triggers a React Query invalidation for that venue's slot list rather than patching client state directly. The socket says _what changed_; React Query remains the single source of truth for _what the data is_. Two caches with two update paths is how subtle inconsistency bugs get in.
- Presence renders as an unobtrusive "4 people viewing" indicator, escalating to a per-slot warning on contested times.

---

## 10. Database Schema (Drizzle / PostgreSQL)

Lives in `packages/db/src/schema.ts` — owned by the shared package, not by `apps/api`, so the worker and any future service import the same tables and the same `createDb()` rather than each defining their own. The schema is plain TypeScript, so there is no generated client and no generate step: row types are inferred straight from the table definitions.

Fully normalised: real foreign keys, explicit join tables, and native Postgres enums. Soft delete (`isDeleted` + `deletedAt`) and `createdAt`/`updatedAt` on every primary entity. Pure join and audit rows — memberships, endorsements, tokens, outbox, deliveries, schedule rows — are hard-deleted by design, because they carry no independent meaning; soft-deleting the parent is what matters, and blanket soft delete on join tables quietly breaks uniqueness constraints. Match-log records are hard-deleted too, by the history limit in Epic 9.

**Scope:** 10 domain modules, 34 enums (30 core, 4 extension), full relational modelling, soft delete, timestamps, and snake_case table names throughout.

```ts
// packages/db/drizzle.config.ts

import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/schema.ts",
  out: "./drizzle", // generated SQL migrations + snapshots, committed
  dbCredentials: { url: process.env.DIRECT_URL! }, // session-mode/direct — migrations + Drizzle Studio (§1)
  schemaFilter: ["public"], // Supabase's own auth/storage schemas are never diffed
});
```

```ts
// packages/db/src/client.ts

import { drizzle } from "drizzle-orm/node-postgres";
import * as relations from "./relations";
import * as schema from "./schema";

// DATABASE_URL — Supabase Supavisor pooler, application queries (§1)
export const createDb = (url = process.env.DATABASE_URL!) =>
  drizzle({ connection: url, schema: { ...schema, ...relations } });

export type Db = ReturnType<typeof createDb>;
```

```ts
// packages/db/src/schema.ts

import { sql } from "drizzle-orm";
import {
  boolean,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

// ── Column helpers ──────────────────────────────────────────────────────
// Tables are snake_case; columns take their TS key as their name (camelCase).

const id = () => uuid().primaryKey().defaultRandom();
const timestamptz = () => timestamp({ withTimezone: true }); // every instant is UTC (§10.1)
const defaultNow = () => timestamptz().notNull().defaultNow();
const autoUpdated = () => defaultNow().$onUpdate(() => new Date());

// isDeleted + deletedAt on every primary entity
const softDelete = () => ({
  isDeleted: boolean().notNull().default(false),
  deletedAt: timestamptz(),
});

// ── Enums ───────────────────────────────────────────────────────────────

export const userRole = pgEnum("user_role", ["PLAYER", "TURF_MANAGER", "ADMIN"]);

export const accountStatus = pgEnum("account_status", ["ACTIVE", "LIMITED", "FROZEN", "BANNED"]);

export const matchStatusState = pgEnum("match_status_state", ["IDLE", "ORGANIZING", "INTERESTED"]);

export const attributeCode = pgEnum("attribute_code", ["ATT", "PAS", "STA", "SPE", "TEC", "DEF"]);

export const surfaceType = pgEnum("surface_type", ["INDOOR", "ARTIFICIAL_TURF", "NATURAL_GRASS"]);

export const playerFormat = pgEnum("player_format", ["FORMAT_5V5", "FORMAT_6V6", "FORMAT_7V7"]);

export const slotTimeType = pgEnum("slot_time_type", ["MORNING", "AFTERNOON", "EVENING", "NIGHT"]);

export const slotLifecycle = pgEnum("slot_lifecycle", [
  "AVAILABLE",
  "HELD",
  "BOOKED",
  "BLOCKED", // closed by the manager; never claimable
]);

export const bookingStatus = pgEnum("booking_status", [
  "HELD",
  "PENDING",
  "AWAITING_APPROVAL", // paid; waiting for the manager because the venue has auto-approval off (§6.7)
  "CONFIRMED",
  "CANCELLED",
  "COMPLETED",
]);

export const paymentStatus = pgEnum("payment_status", [
  "UNPAID",
  "PENDING",
  "DEPOSIT_PAID", // the venue's minimum was paid online; the balance is due at the venue (§6.6)
  "PAID",
  "REFUND_PENDING",
  "REFUNDED",
]);

export const refundStatus = pgEnum("refund_status", ["NONE", "REQUESTED", "SUCCEEDED", "FAILED"]);

export const paymentOption = pgEnum("payment_option", ["DEPOSIT", "FULL"]); // §6.6

export const position = pgEnum("position", [
  "ST",
  "CF",
  "LW",
  "RW",
  "LM",
  "RM",
  "CAM",
  "CM",
  "CDM",
  "CB",
  "LB",
  "RB",
  "GK",
]);

export const teamMemberRole = pgEnum("team_member_role", [
  "CAPTAIN",
  "VICE_CAPTAIN", // up to 2 per team (Epic 2)
  "MEMBER",
]);

export const requestDirection = pgEnum("request_direction", ["REQUESTED", "OFFERED"]);

export const requestStatus = pgEnum("request_status", [
  "PENDING",
  "ACCEPTED",
  "DECLINED",
  "INVALIDATED", // the player joined another match that day (Epic 2)
]);

export const adminAlertType = pgEnum("admin_alert_type", [
  "LATE_PULL_OUT",
  "ATTRIBUTE_DISPUTE",
  "USER_REPORT",
  "REFUND_FAILURE",
  "REFRESH_TOKEN_REUSE", // a rotated refresh token was replayed (Epic 1)
  "LATE_PAYMENT_REFUND", // a payment validated after its hold expired was refunded in full (§6.2)
]);

export const adminAlertStatus = pgEnum("admin_alert_status", ["OPEN", "REVIEWING", "RESOLVED"]);

export const notificationType = pgEnum("notification_type", [
  "BOOKING_CONFIRMED",
  "BOOKING_AWAITING_APPROVAL", // to the manager: a paid booking needs approval (§6.7)
  "BOOKING_CANCELLED",
  "REFUND_UPDATE",
  "MATCH_INVITE",
  "ENDORSEMENT_REQUEST",
  "CLUB_INVITE", // invite or join-request received (Epic 7)
  "DIRECT_MESSAGE", // new DM received (Epic 8)
  "TEAM_JOIN_REQUEST", // join request received — captain and VCs (Epic 2)
  "MATCH_RESULT_DUE", // match ended; captain and VCs may submit (Epic 9)
  "MATCH_RESULT_VOTE", // result submitted; participants asked to vote (Epic 9)
  "MATCH_RESULT_DISPUTED", // vote fell short; captain and VCs asked to resubmit (Epic 9)
  "MATCH_RESULT_ACCEPTED", // result accepted; stats applied (Epic 9)
  "MATCH_RESULT_DISCARDED", // result will not count (Epic 9)
]);

export const paymentGateway = pgEnum("payment_gateway", ["SSLCOMMERZ", "STRIPE"]);

export const clubPrivacy = pgEnum("club_privacy", ["OPEN", "INVITE_ONLY", "CLOSED"]);

export const clubMemberRole = pgEnum("club_member_role", ["OWNER", "ADMIN", "MEMBER"]);

export const clubInviteDirection = pgEnum("club_invite_direction", [
  "INVITED", // owner/admin → player
  "REQUESTED", // player → club (open clubs only)
]);

export const clubInviteStatus = pgEnum("club_invite_status", [
  "PENDING",
  "ACCEPTED",
  "DECLINED",
  "EXPIRED",
]);

export const chatRoomType = pgEnum("chat_room_type", ["GLOBAL", "CLUB", "DIRECT"]);

export const chatSenderPermission = pgEnum("chat_sender_permission", [
  "FULL", // can read and post
  "READONLY", // can read only (Turf Manager in GLOBAL room)
]);

export const matchResultStatus = pgEnum("match_result_status", [
  "AWAITING_RESULT",
  "VOTING", // 24h
  "AWAITING_RESUBMISSION",
  "REVOTING", // 72h
  "ACCEPTED",
  "DISCARDED",
]);

export const voteValue = pgEnum("vote_value", ["UP", "DOWN"]);

export const traitKind = pgEnum("trait_kind", ["STRENGTH", "WEAKNESS"]);

export const moderationStatus = pgEnum("moderation_status", ["PENDING", "APPROVED", "REJECTED"]);

export const priceRuleScope = pgEnum("price_rule_scope", [
  "DATE", // one date — beats the two below
  "DATE_RANGE", // beats ALWAYS
  "ALWAYS", // beats the band price
]);

// ── Core identity ───────────────────────────────────────────────────────

export const users = pgTable(
  "users",
  {
    id: id(),
    email: text().notNull().unique(),
    passwordHash: text().notNull(),
    fullName: text().notNull(),
    role: userRole().notNull(),
    accountStatus: accountStatus().notNull().default("ACTIVE"),
    emailVerified: boolean().notNull().default(false),
    phoneOptional: text(),
    avatarUrl: text(),
    gateways: text().array().notNull().default(sql`'{}'`), // preferred payment method tags: bKash, Nagad, Upay, Others
    customGatewayText: text(),
    ...softDelete(),
    createdAt: defaultNow(),
    updatedAt: autoUpdated(),
  },
  (t) => [index("users_role_idx").on(t.role)],
);

export const playerProfiles = pgTable("player_profiles", {
  id: id(),
  userId: uuid()
    .notNull()
    .unique()
    .references(() => users.id),
  positions: position().array().notNull(), // 1–3, chosen at registration
  lockedPosition: position(), // player-locked preferred position, always shown first (Epic 10)
  currentStatus: matchStatusState().notNull().default("IDLE"),
  cooldownExpiryTimestamp: timestamptz(),
  accumulatedStars: integer().notNull().default(0), // star-player picks from accepted results (Epic 9)
  matchesPlayed: integer().notNull().default(0), // every logged match
  verifiedMatches: integer().notNull().default(0), // accepted results; Played for fun = matchesPlayed - verifiedMatches
  goals: integer().notNull().default(0), // accepted results only
  assists: integer().notNull().default(0), // accepted results only
  heightCm: integer(),
  weightKg: integer(),
  overallRating: integer().notNull().default(0), // rating at the position shown first (Epic 10); stored for tier and Ladder queries
  ...softDelete(),
  createdAt: defaultNow(),
  updatedAt: autoUpdated(),
});

export const playerAttributes = pgTable(
  "player_attributes",
  {
    id: id(),
    playerProfileId: uuid()
      .notNull()
      .references(() => playerProfiles.id),
    code: attributeCode().notNull(),
    selfRating: integer().notNull(), // 40–95; editable until the first endorsement arrives, then frozen (Epic 1)
    value: integer().notNull(), // current rating: 2-year average of counted endorsements, self-rating included (Epic 10)
    createdAt: defaultNow(),
    updatedAt: autoUpdated(),
  },
  (t) => [unique().on(t.playerProfileId, t.code)],
);

// ── Endorsements & rating settings (Epic 10) ───────────────────────────

export const endorsements = pgTable(
  "endorsements",
  {
    id: id(),
    subjectId: uuid() // the player being endorsed
      .notNull()
      .references(() => users.id),
    endorserId: uuid()
      .notNull()
      .references(() => users.id),
    matchId: uuid() // required at creation: an accepted match both were on; nulled if pruned
      .references(() => matches.id, { onDelete: "set null" }),
    position: position().notNull(), // the subject's displayed position when written; picks the weights
    overall: integer().notNull(), // weighted from the scores, rounded to nearest
    comment: text(),
    commentStatus: moderationStatus(), // null when there is no comment; public only once APPROVED
    isAnonymous: boolean().notNull().default(false), // hides the endorser from the player and the public, never from admins
    ...softDelete(), // removed by an admin; no longer counted
    createdAt: defaultNow(),
  },
  (t) => [
    unique().on(t.matchId, t.endorserId, t.subjectId), // once per teammate per match
    index("endorsements_subject_created_idx").on(t.subjectId, t.createdAt), // the 2-year rating window
    index("endorsements_comment_status_idx").on(t.commentStatus), // moderation queue
  ],
);

export const endorsementScores = pgTable(
  "endorsement_scores",
  {
    id: id(),
    endorsementId: uuid()
      .notNull()
      .references(() => endorsements.id, { onDelete: "cascade" }),
    code: attributeCode().notNull(),
    value: integer().notNull(), // within the admin's attribute range (default 40–100)
  },
  (t) => [unique().on(t.endorsementId, t.code)],
);

export const traits = pgTable("traits", {
  id: id(),
  name: text().notNull().unique(), // e.g. Finishing, Press Resistance, One-on-One (GK)
  isActive: boolean().notNull().default(true), // a retired trait leaves the form but keeps its history
  createdAt: defaultNow(),
});

export const endorsementTraits = pgTable(
  "endorsement_traits",
  {
    id: id(),
    endorsementId: uuid()
      .notNull()
      .references(() => endorsements.id, { onDelete: "cascade" }),
    traitId: uuid()
      .notNull()
      .references(() => traits.id),
    kind: traitKind().notNull(),
  },
  (t) => [unique().on(t.endorsementId, t.traitId)], // a trait is a strength or a weakness, not both
);

export const positionWeights = pgTable(
  "position_weights",
  {
    id: id(),
    position: position().notNull(),
    code: attributeCode().notNull(),
    percent: integer().notNull(), // .45 is stored as 45; a position's six rows must sum to 100
    updatedAt: autoUpdated(),
  },
  (t) => [unique().on(t.position, t.code)],
);

export const ratingSettings = pgTable("rating_settings", {
  id: integer().primaryKey().default(1), // a single row, edited by admins
  attributeMin: integer().notNull().default(40),
  attributeMax: integer().notNull().default(100),
  overallMin: integer().notNull().default(40),
  overallMax: integer().notNull().default(100),
  selfRatingMax: integer().notNull().default(95),
  aboveSelfMaxEndorsers: integer().notNull().default(10), // different players needed to rate above selfRatingMax
  strengthThreshold: integer().notNull().default(10), // trait score (strength ticks − weakness ticks) at or above which a strength shows
  weaknessThreshold: integer().notNull().default(-25), // trait score at or below which a weakness shows
  traitsShownPerSide: integer().notNull().default(5),
  windowMonths: integer().notNull().default(24),
  updatedById: uuid(),
  updatedAt: autoUpdated(),
});

// ── Venues & slots ──────────────────────────────────────────────────────

export const fieldVenues = pgTable(
  "field_venues",
  {
    id: id(),
    managerId: uuid()
      .notNull()
      .references(() => users.id),
    title: text().notNull(),
    shortDescription: text().notNull(),
    fullDescription: text().notNull(),
    location: text().notNull(),
    surfaceType: surfaceType().notNull(),
    supportedFormats: playerFormat().array().notNull(),
    amenities: text().array().notNull().default(sql`'{}'`),
    imageUrls: text().array().notNull().default(sql`'{}'`),
    rating: doublePrecision().notNull().default(0),
    slotDurationMinutes: integer(), // set in the schedule wizard; no slots are generated while null
    slotHorizonDays: integer().notNull().default(20), // days ahead slots are generated — set by the manager
    bookingWindowDays: integer().notNull().default(20), // days ahead players can see and book; never above slotHorizonDays
    minDepositPercent: integer().notNull().default(100), // smallest share payable online to book, 1–100, set by the manager; 100 = full payment only (§6.6)
    autoApproveBookings: boolean().notNull().default(true), // off: the manager approves each paid booking within 9 hours (§6.7)
    ...softDelete(),
    createdAt: defaultNow(),
    updatedAt: autoUpdated(),
  },
  (t) => [
    index("field_venues_manager_idx").on(t.managerId),
    index("field_venues_surface_rating_idx").on(t.surfaceType, t.rating), // /explore filter + sort path
  ],
);

// Weekly schedule & special prices (Epic 3) — a venue's settings.
// Saving the wizard or removing a rule deletes the old rows and writes the new
// ones. Nothing points at these rows — every slot keeps its own copy of its
// time and price — so they are deleted outright rather than soft-deleted.
// All "HH:MM" values are Asia/Dhaka wall-clock times.

export const venueOpeningWindows = pgTable(
  "venue_opening_windows",
  {
    id: id(),
    venueId: uuid()
      .notNull()
      .references(() => fieldVenues.id, { onDelete: "cascade" }),
    dayOfWeek: integer().notNull(), // 0 = Sunday … 6 = Saturday; a day with no rows is an off day
    opensAt: text().notNull(), // "HH:MM"
    closesAt: text().notNull(), // "HH:MM"; earlier than opensAt = closes after midnight
    createdAt: defaultNow(),
  },
  (t) => [index("venue_opening_windows_venue_day_idx").on(t.venueId, t.dayOfWeek)],
);

export const venuePriceBands = pgTable(
  "venue_price_bands",
  {
    id: id(),
    venueId: uuid()
      .notNull()
      .references(() => fieldVenues.id, { onDelete: "cascade" }),
    name: text().notNull(), // defaults: Morning, Afternoon, Evening, Night; freely renamed
    startsAt: text().notNull(), // "HH:MM"
    endsAt: text().notNull(), // "HH:MM"; earlier than startsAt = runs past midnight
    price: integer().notNull(), // integer BDT
    weekendPrice: integer(), // Friday and Saturday; null = same as price
    createdAt: defaultNow(),
  },
  (t) => [index("venue_price_bands_venue_idx").on(t.venueId)],
);

export const venuePriceRules = pgTable(
  "venue_price_rules",
  {
    id: id(),
    venueId: uuid()
      .notNull()
      .references(() => fieldVenues.id, { onDelete: "cascade" }),
    fromTime: text().notNull(), // "HH:MM" — applies to slots starting at or after this…
    toTime: text().notNull(), // "HH:MM" — …and before this; earlier than fromTime = past midnight
    scope: priceRuleScope().notNull(),
    startDate: date(), // DATE: the day; DATE_RANGE: the first day; ALWAYS: null
    endDate: date(), // DATE_RANGE: the last day, inclusive; otherwise null
    price: integer().notNull(), // integer BDT
    createdAt: defaultNow(), // the newer rule wins a tie within one scope
  },
  (t) => [index("venue_price_rules_venue_scope_idx").on(t.venueId, t.scope)],
);

export const venueClosures = pgTable(
  "venue_closures",
  {
    id: id(),
    venueId: uuid()
      .notNull()
      .references(() => fieldVenues.id, { onDelete: "cascade" }),
    startDate: date().notNull(),
    endDate: date().notNull(), // inclusive
    reason: text().notNull(),
    createdAt: defaultNow(),
  },
  (t) => [index("venue_closures_venue_start_idx").on(t.venueId, t.startDate)],
);

export const slotConfigurations = pgTable(
  "slot_configurations",
  {
    id: id(),
    fieldId: uuid()
      .notNull()
      .references(() => fieldVenues.id),
    slotDate: date().notNull(), // Dhaka business day of the opening window that produced it
    startsAt: timestamptz().notNull(), // real start instant (UTC)
    endsAt: timestamptz().notNull(), // real end instant (UTC)
    timeType: slotTimeType().notNull(), // fixed standard window of startsAt — the player filter
    baseStandardPrice: integer().notNull(), // integer BDT
    promotionalOfferPrice: integer(),
    lifecycle: slotLifecycle().notNull().default("AVAILABLE"),
    holdExpiresAt: timestamptz(),
    isOverridden: boolean().notNull().default(false), // hand-edited or one-off; schedule edits leave it alone
    ...softDelete(),
    createdAt: defaultNow(),
    updatedAt: autoUpdated(),
  },
  (t) => [
    index("slot_configurations_field_date_idx").on(t.fieldId, t.slotDate), // availability grid by day
    index("slot_configurations_lifecycle_idx").on(t.lifecycle), // hold-expiry sweep
    // Keeps the rolling generator idempotent (§10.1)
    uniqueIndex("live_slot_start_time")
      .on(t.fieldId, t.startsAt)
      .where(sql`"isDeleted" = false`),
  ],
);

// ── Booking & payments ──────────────────────────────────────────────────

export const bookingContracts = pgTable(
  "booking_contracts",
  {
    id: id(),
    slotId: uuid()
      .notNull()
      .references(() => slotConfigurations.id),
    bookerId: uuid() // pays for the slot and captains its team (Epic 2)
      .notNull()
      .references(() => users.id),
    status: bookingStatus().notNull().default("HELD"),
    kickoffTimestamp: timestamptz().notNull(), // copied from slot.startsAt at claim time
    cancelledById: uuid(),
    flaggedToAdmin: boolean().notNull().default(false),

    amount: integer().notNull(), // integer BDT — the slot's full price
    currency: text().notNull().default("BDT"),
    paymentOption: paymentOption(), // DEPOSIT or FULL, chosen at checkout; null until checkout starts (§6.6)
    onlineAmount: integer(), // integer BDT charged through the gateway — the deposit or the full price
    balanceCollectedAt: timestamptz(), // optional: the manager marked the at-venue balance received; nothing depends on it (§6.6)
    approvalDeadlineAt: timestamptz(), // set when a paid booking awaits approval: payment + 9 h, or kickoff if sooner (§6.7)
    paymentGateway: paymentGateway(), // set on checkout initiation; null until checkout starts
    paymentStatus: paymentStatus().notNull().default("UNPAID"),
    sslTranId: text(),
    sslBankTranId: text(),
    stripePaymentIntentId: text(), // set for STRIPE gateway; used for refunds
    refundStatus: refundStatus().notNull().default("NONE"),
    refundedAt: timestamptz(),

    ...softDelete(),
    createdAt: defaultNow(),
    updatedAt: autoUpdated(),
  },
  (t) => [
    index("booking_contracts_slot_idx").on(t.slotId),
    index("booking_contracts_booker_idx").on(t.bookerId),
    index("booking_contracts_status_idx").on(t.status),
    // A slot sells once — see §6, Anti-Double-Sell
    uniqueIndex("booking_active_slot")
      .on(t.slotId)
      .where(sql`status IN ('HELD','AWAITING_APPROVAL','CONFIRMED')`),
  ],
);

// ── Reviews ─────────────────────────────────────────────────────────────

export const reviews = pgTable(
  "reviews",
  {
    id: id(),
    authorId: uuid()
      .notNull()
      .references(() => users.id),
    venueId: uuid() // venue reviews only — player feedback is an Endorsement (Epic 10)
      .notNull()
      .references(() => fieldVenues.id),
    matchId: uuid() // the author's match at this venue that unlocked the review; nulled if pruned
      .references(() => matches.id, { onDelete: "set null" }),
    rating: integer().notNull(), // 1–5, validated at the service layer
    comment: text().notNull(),
    ...softDelete(),
    createdAt: defaultNow(),
    updatedAt: autoUpdated(),
  },
  (t) => [
    unique().on(t.authorId, t.venueId), // one review per player per venue; editing updates this row
    index("reviews_venue_idx").on(t.venueId),
  ],
);

// ── Teams & matchmaking ─────────────────────────────────────────────────

export const teams = pgTable(
  "teams",
  {
    id: id(),
    bookingContractId: uuid() // one team per booking, created when the booking is confirmed (Epic 2)
      .notNull()
      .unique()
      .references(() => bookingContracts.id),
    captainId: uuid() // = the booking's bookerId
      .notNull()
      .references(() => users.id),
    fieldId: uuid() // copied from the booking's slot; a booking's slot never changes
      .notNull()
      .references(() => fieldVenues.id),
    slotId: uuid() // copied from the booking
      .notNull()
      .references(() => slotConfigurations.id),
    name: text(), // optional; shown on match log cards
    isRecruiting: boolean().notNull().default(false), // listed on the Difficulty Ladder; accepts join requests
    format: playerFormat().notNull(),
    rosterLimit: integer().notNull(), // derived from format, e.g. FORMAT_6V6 -> 12
    ...softDelete(),
    createdAt: defaultNow(),
    updatedAt: autoUpdated(),
  },
  (t) => [index("teams_captain_idx").on(t.captainId)],
);

export const teamMemberships = pgTable(
  "team_memberships",
  {
    id: id(),
    teamId: uuid()
      .notNull()
      .references(() => teams.id),
    playerId: uuid()
      .notNull()
      .references(() => users.id),
    role: teamMemberRole().notNull().default("MEMBER"),
    matchDate: date().notNull(), // copied from the slot's slotDate; backs the one-match-per-day index
    joinedAt: defaultNow(),
  },
  (t) => [
    unique().on(t.teamId, t.playerId),
    // One match per day — see Epic 2
    uniqueIndex("one_match_per_day")
      .on(t.playerId, t.matchDate)
      .where(sql`role <> 'CAPTAIN'`),
  ],
);

export const teamJoinRequests = pgTable("team_join_requests", {
  id: id(),
  teamId: uuid()
    .notNull()
    .references(() => teams.id),
  playerId: uuid()
    .notNull()
    .references(() => users.id),
  direction: requestDirection().notNull(), // 'requested' = player -> team, 'offered' = captain -> player
  status: requestStatus().notNull().default("PENDING"),
  createdAt: defaultNow(),
  updatedAt: autoUpdated(),
});

// ── Match log & result verification (Epic 9) ───────────────────────────
//
// Hard-deleted by the history limit, not soft-deleted: a match goes when the
// last participant's log entry is pruned, taking its result rows with it.

export const matches = pgTable(
  "matches",
  {
    id: id(),
    bookingContractId: uuid()
      .notNull()
      .unique()
      .references(() => bookingContracts.id),
    homeTeamId: uuid()
      .notNull()
      .unique()
      .references(() => teams.id),
    awayTeamId: uuid() // Phase 2 VS matches; null in Phase 1
      .unique()
      .references(() => teams.id),
    venueId: uuid()
      .notNull()
      .references(() => fieldVenues.id),

    // Snapshots taken when the match is logged, so a card reads the same after renames or deletions
    kickoffAt: timestamptz().notNull(),
    venueName: text().notNull(),
    homeTeamName: text(),
    captainName: text().notNull(),
    format: playerFormat().notNull(),
    averageOverall: integer().notNull(), // team average; mapped to a Difficulty Ladder tier for display

    resultStatus: matchResultStatus().notNull().default("AWAITING_RESULT"),
    resultWindowOpenedAt: timestamptz().notNull(), // match end, or the dispute notice for a resubmission
    resultWindowClosesAt: timestamptz().notNull(), // opened + 7 days; per-person next-kickoff cut-offs are checked on submit
    resultFinalizedAt: timestamptz(),
    createdAt: defaultNow(),
    updatedAt: autoUpdated(),
  },
  (t) => [index("matches_result_deadline_idx").on(t.resultStatus, t.resultWindowClosesAt)], // deadline sweep
);

export const matchLogEntries = pgTable(
  "match_log_entries",
  {
    id: id(),
    matchId: uuid()
      .notNull()
      .references(() => matches.id, { onDelete: "cascade" }),
    playerId: uuid()
      .notNull()
      .references(() => users.id),
    teamId: uuid() // the player's side; Phase 2 H/A compares this with matches.homeTeamId
      .notNull()
      .references(() => teams.id),
    isCaptain: boolean().notNull().default(false), // shows the "C" label
    pinnedAt: timestamptz(), // pinned entries (max 5) are exempt from the 20-entry limit
    createdAt: defaultNow(),
  },
  (t) => [
    unique().on(t.matchId, t.playerId),
    index("match_log_entries_ledger_idx").on(t.playerId, t.pinnedAt, t.createdAt), // ledger read + pruning
  ],
);

export const matchResultSubmissions = pgTable(
  "match_result_submissions",
  {
    id: id(),
    matchId: uuid()
      .notNull()
      .references(() => matches.id, { onDelete: "cascade" }),
    attempt: integer().notNull(), // 1 = submission, 2 = resubmission
    submittedById: uuid()
      .notNull()
      .references(() => users.id),
    homeScore: integer().notNull(),
    awayScore: integer().notNull(),
    voteClosesAt: timestamptz().notNull(), // +24h on attempt 1, +72h on attempt 2
    createdAt: defaultNow(),
  },
  (t) => [
    unique().on(t.matchId, t.attempt),
    index("match_result_submissions_vote_close_idx").on(t.voteClosesAt), // vote-close sweep
  ],
);

export const matchResultPlayerStats = pgTable(
  "match_result_player_stats",
  {
    id: id(),
    submissionId: uuid()
      .notNull()
      .references(() => matchResultSubmissions.id, { onDelete: "cascade" }),
    playerId: uuid()
      .notNull()
      .references(() => users.id),
    goals: integer().notNull().default(0),
    assists: integer().notNull().default(0),
    isStarPlayer: boolean().notNull().default(false),
  },
  (t) => [unique().on(t.submissionId, t.playerId)],
);

export const matchResultVotes = pgTable(
  "match_result_votes",
  {
    id: id(),
    submissionId: uuid()
      .notNull()
      .references(() => matchResultSubmissions.id, { onDelete: "cascade" }),
    voterId: uuid()
      .notNull()
      .references(() => users.id),
    value: voteValue().notNull(),
    createdAt: defaultNow(),
    updatedAt: autoUpdated(),
  },
  (t) => [unique().on(t.submissionId, t.voterId)], // one vote per participant per submission; changeable until close
);

// ── Clubs (Epic 7) ─────────────────────────────────────────────────────

export const clubs = pgTable(
  "clubs",
  {
    id: id(),
    name: text().notNull().unique(), // 3–30 chars, platform-wide unique
    tag: text().notNull().unique(), // 3–5 uppercase letters
    tagChangedAt: timestamptz(), // null = the one allowed tag change is still unused
    description: varchar({ length: 200 }),
    ownerId: uuid()
      .notNull()
      .references(() => users.id),
    privacy: clubPrivacy().notNull().default("INVITE_ONLY"),
    ...softDelete(),
    createdAt: defaultNow(),
    updatedAt: autoUpdated(),
  },
  (t) => [index("clubs_privacy_idx").on(t.privacy)],
);

export const clubMemberships = pgTable(
  "club_memberships",
  {
    id: id(),
    clubId: uuid()
      .notNull()
      .references(() => clubs.id),
    userId: uuid() // unique: one club per player at a time
      .notNull()
      .unique()
      .references(() => users.id),
    role: clubMemberRole().notNull().default("MEMBER"),
    joinedAt: defaultNow(),
  },
  (t) => [unique().on(t.clubId, t.userId)],
);

export const clubInvites = pgTable(
  "club_invites",
  {
    id: id(),
    clubId: uuid()
      .notNull()
      .references(() => clubs.id),
    inviterId: uuid()
      .notNull()
      .references(() => users.id),
    inviteeId: uuid()
      .notNull()
      .references(() => users.id),
    direction: clubInviteDirection().notNull(),
    status: clubInviteStatus().notNull().default("PENDING"),
    expiresAt: timestamptz().notNull(), // 48h from createdAt; a sweep job marks EXPIRED
    createdAt: defaultNow(),
    updatedAt: autoUpdated(),
  },
  (t) => [
    unique().on(t.clubId, t.inviteeId, t.direction), // one pending invite per direction per target
    index("club_invites_expiry_idx").on(t.status, t.expiresAt), // expiry sweep query
  ],
);

// ── Messaging & Chat (Epic 8) ───────────────────────────────────────────

export const chatRooms = pgTable("chat_rooms", {
  id: id(),
  type: chatRoomType().notNull(),
  clubId: uuid() // set when type = CLUB; ties 1:1 to a club
    .unique()
    .references(() => clubs.id),
  name: text(), // display name, used for CLUB rooms
  createdAt: defaultNow(),
});

export const chatRoomMembers = pgTable(
  "chat_room_members",
  {
    id: id(),
    roomId: uuid()
      .notNull()
      .references(() => chatRooms.id),
    userId: uuid()
      .notNull()
      .references(() => users.id),
    permission: chatSenderPermission().notNull().default("FULL"),
    joinedAt: defaultNow(),
    lastReadAt: timestamptz(),
  },
  (t) => [unique().on(t.roomId, t.userId)],
);

export const chatMessages = pgTable(
  "chat_messages",
  {
    id: id(),
    roomId: uuid()
      .notNull()
      .references(() => chatRooms.id),
    senderId: uuid()
      .notNull()
      .references(() => users.id),
    onBehalfOfClubId: uuid(), // set when Club Admin sends DM "as club"; display-only
    content: varchar({ length: 500 }).notNull(),
    ...softDelete(),
    deletedById: uuid(), // admin or room owner who removed the message
    createdAt: defaultNow(),
  },
  (t) => [index("chat_messages_room_created_idx").on(t.roomId, t.createdAt)], // primary read path: latest N messages per room
);

// ── Admin & notifications ───────────────────────────────────────────────

export const adminAlerts = pgTable(
  "admin_alerts",
  {
    id: id(),
    type: adminAlertType().notNull(),
    status: adminAlertStatus().notNull().default("OPEN"),
    subjectUserId: uuid()
      .notNull()
      .references(() => users.id),
    relatedContractId: uuid().references(() => bookingContracts.id),
    details: text().notNull(),
    resolvedAt: timestamptz(),
    resolvedByAdminId: uuid().references(() => users.id),
    ...softDelete(),
    createdAt: defaultNow(),
    updatedAt: autoUpdated(),
  },
  (t) => [index("admin_alerts_status_idx").on(t.status)],
);

export const notifications = pgTable(
  "notifications",
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => users.id),
    type: notificationType().notNull(),
    message: text().notNull(),
    relatedContractId: uuid().references(() => bookingContracts.id),
    // One of these is set depending on `type`. "set null" because club invites and
    // matches are hard-deleted by design and a notification must not block that.
    relatedTeamId: uuid().references(() => teams.id, { onDelete: "set null" }),
    relatedMatchId: uuid().references(() => matches.id, { onDelete: "set null" }),
    relatedClubInviteId: uuid().references(() => clubInvites.id, { onDelete: "set null" }),
    relatedChatRoomId: uuid().references(() => chatRooms.id, { onDelete: "set null" }),
    read: boolean().notNull().default(false),
    ...softDelete(),
    createdAt: defaultNow(),
    updatedAt: autoUpdated(),
  },
  (t) => [index("notifications_user_read_idx").on(t.userId, t.read)],
);

// ── Auth support tables (custom JWT flow — no third-party auth library) ──

export const emailVerificationTokens = pgTable("email_verification_tokens", {
  id: id(),
  userId: uuid()
    .notNull()
    .references(() => users.id),
  token: text().notNull().unique(),
  expiresAt: timestamptz().notNull(),
  createdAt: defaultNow(),
});

export const passwordResetTokens = pgTable("password_reset_tokens", {
  id: id(),
  userId: uuid()
    .notNull()
    .references(() => users.id),
  token: text().notNull().unique(),
  expiresAt: timestamptz().notNull(),
  usedAt: timestamptz(),
  createdAt: defaultNow(),
});

// ── Public forms (§5.2) ─────────────────────────────────────────────────
//
// Append-only records — no soft delete, same reasoning as the audit rows.

export const contactMessages = pgTable(
  "contact_messages",
  {
    id: id(),
    name: text().notNull(),
    email: text().notNull(),
    message: text().notNull(),
    createdAt: defaultNow(),
  },
  (t) => [index("contact_messages_created_idx").on(t.createdAt)],
);

export const newsletterSubscribers = pgTable("newsletter_subscribers", {
  id: id(),
  email: text().notNull().unique(), // a repeat sign-up is a no-op
  createdAt: defaultNow(),
});

// ═══════════════════════════════════════════════════════════════════════
//  EXTENSION TABLES  —  Phase 2 / 3
//  Everything above is the core (Phase 1) schema. Everything below exists to
//  make the system operationally correct under retries, restarts, and
//  concurrent load. Foreign keys resolve lazily (`.references(() => …)`), so
//  declaration order does not matter and these are grouped here rather than
//  interleaved above.
// ═══════════════════════════════════════════════════════════════════════

export const outboxStatus = pgEnum("outbox_status", ["PENDING", "PUBLISHED", "FAILED"]);

export const webhookEventType = pgEnum("webhook_event_type", [
  "BOOKING_CONFIRMED",
  "BOOKING_CANCELLED",
  "REFUND_COMPLETED",
  "SLOT_RELEASED",
]);

export const webhookDeliveryStatus = pgEnum("webhook_delivery_status", [
  "PENDING",
  "DELIVERED",
  "FAILED",
  "EXHAUSTED",
]);

export const oauthProvider = pgEnum("oauth_provider", ["GOOGLE"]);

// ── Refresh token rotation with reuse detection (§4) ─────
//
// Refresh tokens are stored HASHED, never plaintext — a database leak must
// not hand over live sessions. `familyId` groups every token descended from
// one login: presenting an already-rotated token proves theft, so the whole
// family is revoked at once rather than just the replayed token.

export const refreshTokens = pgTable(
  "refresh_tokens",
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text().notNull().unique(), // SHA-256 of the token
    familyId: uuid().notNull(), // rotation lineage from one login
    expiresAt: timestamptz().notNull(),
    rotatedAt: timestamptz(), // non-null once used; replay => theft
    revokedAt: timestamptz(),
    userAgent: text(),
    ipAddress: text(),
    createdAt: defaultNow(),
  },
  (t) => [
    index("refresh_tokens_user_idx").on(t.userId),
    index("refresh_tokens_family_idx").on(t.familyId),
    index("refresh_tokens_expires_idx").on(t.expiresAt), // supports the cleanup sweep
  ],
);

// ── OAuth identity linking (§4 Epic 1) ──────────────────────────────────
//
// A separate table rather than columns on users, because one account may
// eventually link several providers. The compound unique is what makes
// "sign in with Google using an email that already exists" LINK to the
// existing user instead of creating a duplicate.

export const oauthAccounts = pgTable(
  "oauth_accounts",
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: oauthProvider().notNull(),
    providerAccountId: text().notNull(),
    createdAt: defaultNow(),
    updatedAt: autoUpdated(),
  },
  (t) => [
    unique().on(t.provider, t.providerAccountId),
    index("oauth_accounts_user_idx").on(t.userId),
  ],
);

// ── Transactional outbox (§6.3) ─────────────────────────────────────────
//
// Written in the SAME transaction as the state change it describes, so a
// crash can never leave "booking confirmed" true while its event was never
// published. A relay job polls PENDING rows and publishes to Redis Streams.
// Delivery is at-least-once; consumers are idempotent to compensate.

export const outboxEvents = pgTable(
  "outbox_events",
  {
    id: id(),
    eventType: text().notNull(), // e.g. "booking.confirmed"
    aggregateType: text().notNull(), // e.g. "BookingContract"
    aggregateId: text().notNull(),
    payload: jsonb().notNull(),
    status: outboxStatus().notNull().default("PENDING"),
    attempts: integer().notNull().default(0),
    lastError: text(),
    publishedAt: timestamptz(),
    createdAt: defaultNow(),
  },
  (t) => [
    index("outbox_events_status_created_idx").on(t.status, t.createdAt), // the relay's polling query
    index("outbox_events_aggregate_idx").on(t.aggregateType, t.aggregateId),
  ],
);

// ── Inbound idempotency (§6.3) ──────────────────────────────────────────
//
// SSLCommerz delivers IPN at least once. The unique constraint on `key` is
// inserted INSIDE the state-change transaction, so a duplicate rolls the
// whole thing back rather than double-confirming a booking. The stored
// response is replayed so the retry still sees 200 and stops retrying.

export const idempotencyKeys = pgTable(
  "idempotency_keys",
  {
    id: id(),
    key: text().notNull().unique(), // e.g. "sslcz:{tran_id}:{status}"
    scope: text().notNull(), // "payment_ipn" | "refund" | ...
    responseStatus: integer().notNull(),
    responseBody: jsonb().notNull(),
    createdAt: defaultNow(),
    expiresAt: timestamptz().notNull(), // pruned by a scheduled job
  },
  (t) => [index("idempotency_keys_expires_idx").on(t.expiresAt)],
);

// ── Outbound webhooks (§4 Epic 6) ───────────────────────────────────────

export const webhookSubscriptions = pgTable(
  "webhook_subscriptions",
  {
    id: id(),
    ownerId: uuid()
      .notNull()
      .references(() => users.id),
    url: text().notNull(),
    secret: text().notNull(), // HMAC-SHA256 signing key
    events: webhookEventType().array().notNull(),
    isActive: boolean().notNull().default(true),
    failureStreak: integer().notNull().default(0), // auto-disables at threshold
    lastSuccessAt: timestamptz(),
    ...softDelete(),
    createdAt: defaultNow(),
    updatedAt: autoUpdated(),
  },
  (t) => [index("webhook_subscriptions_owner_idx").on(t.ownerId)],
);

export const webhookDeliveries = pgTable(
  "webhook_deliveries",
  {
    id: id(),
    subscriptionId: uuid()
      .notNull()
      .references(() => webhookSubscriptions.id, { onDelete: "cascade" }),
    eventType: webhookEventType().notNull(),
    payload: jsonb().notNull(),
    status: webhookDeliveryStatus().notNull().default("PENDING"),
    attempts: integer().notNull().default(0),
    responseStatus: integer(),
    responseBody: text(), // truncated excerpt
    durationMs: integer(),
    nextRetryAt: timestamptz(),
    deliveredAt: timestamptz(),
    createdAt: defaultNow(),
  },
  (t) => [
    index("webhook_deliveries_subscription_created_idx").on(t.subscriptionId, t.createdAt),
    index("webhook_deliveries_retry_idx").on(t.status, t.nextRetryAt), // retry scheduler query
  ],
);

// ── Row types ───────────────────────────────────────────────────────────
// The entity names the rest of this document uses: `bookingContracts` is the
// table, `BookingContract` is its row, so `BookingContract.status` is that column.

export type User = typeof users.$inferSelect;
export type PlayerProfile = typeof playerProfiles.$inferSelect;
export type PlayerAttribute = typeof playerAttributes.$inferSelect;
export type Endorsement = typeof endorsements.$inferSelect;
export type EndorsementScore = typeof endorsementScores.$inferSelect;
export type Trait = typeof traits.$inferSelect;
export type EndorsementTrait = typeof endorsementTraits.$inferSelect;
export type PositionWeight = typeof positionWeights.$inferSelect;
export type RatingSettings = typeof ratingSettings.$inferSelect;
export type FieldVenue = typeof fieldVenues.$inferSelect;
export type VenueOpeningWindow = typeof venueOpeningWindows.$inferSelect;
export type VenuePriceBand = typeof venuePriceBands.$inferSelect;
export type VenuePriceRule = typeof venuePriceRules.$inferSelect;
export type VenueClosure = typeof venueClosures.$inferSelect;
export type SlotConfiguration = typeof slotConfigurations.$inferSelect;
export type BookingContract = typeof bookingContracts.$inferSelect;
export type Review = typeof reviews.$inferSelect;
export type Team = typeof teams.$inferSelect;
export type TeamMembership = typeof teamMemberships.$inferSelect;
export type TeamJoinRequest = typeof teamJoinRequests.$inferSelect;
export type Match = typeof matches.$inferSelect;
export type MatchLogEntry = typeof matchLogEntries.$inferSelect;
export type MatchResultSubmission = typeof matchResultSubmissions.$inferSelect;
export type MatchResultPlayerStat = typeof matchResultPlayerStats.$inferSelect;
export type MatchResultVote = typeof matchResultVotes.$inferSelect;
export type Club = typeof clubs.$inferSelect;
export type ClubMembership = typeof clubMemberships.$inferSelect;
export type ClubInvite = typeof clubInvites.$inferSelect;
export type ChatRoom = typeof chatRooms.$inferSelect;
export type ChatRoomMember = typeof chatRoomMembers.$inferSelect;
export type ChatMessage = typeof chatMessages.$inferSelect;
export type AdminAlert = typeof adminAlerts.$inferSelect;
export type Notification = typeof notifications.$inferSelect;
export type EmailVerificationToken = typeof emailVerificationTokens.$inferSelect;
export type PasswordResetToken = typeof passwordResetTokens.$inferSelect;
export type ContactMessage = typeof contactMessages.$inferSelect;
export type NewsletterSubscriber = typeof newsletterSubscribers.$inferSelect;
export type RefreshToken = typeof refreshTokens.$inferSelect;
export type OAuthAccount = typeof oauthAccounts.$inferSelect;
export type OutboxEvent = typeof outboxEvents.$inferSelect;
export type IdempotencyKey = typeof idempotencyKeys.$inferSelect;
export type WebhookSubscription = typeof webhookSubscriptions.$inferSelect;
export type WebhookDelivery = typeof webhookDeliveries.$inferSelect;
```

The foreign keys above are the database's relations. Drizzle's relational query API (`db.query.bookingContracts.findFirst({ with: { slot: true, team: true } })`) also needs them declared for the type system, in `packages/db/src/relations.ts` — one `relations()` block per table, mirroring its foreign keys. Where two foreign keys join the same pair of tables, `relationName` tells them apart: `endorsements` → `users` (subject, endorser), `clubInvites` → `users` (inviter, invitee), `adminAlerts` → `users` (subject, resolver), and `matches` → `teams` (home, away).

```ts
// packages/db/src/relations.ts (excerpt)

import { relations } from "drizzle-orm";
import {
  bookingContracts,
  endorsements,
  endorsementScores,
  endorsementTraits,
  matches,
  slotConfigurations,
  teams,
  users,
} from "./schema";

export const bookingContractsRelations = relations(bookingContracts, ({ one }) => ({
  slot: one(slotConfigurations, {
    fields: [bookingContracts.slotId],
    references: [slotConfigurations.id],
  }),
  booker: one(users, { fields: [bookingContracts.bookerId], references: [users.id] }),
  team: one(teams), // the foreign key lives on teams.bookingContractId
  match: one(matches),
}));

export const endorsementsRelations = relations(endorsements, ({ one, many }) => ({
  subject: one(users, {
    fields: [endorsements.subjectId],
    references: [users.id],
    relationName: "endorsementSubject",
  }),
  endorser: one(users, {
    fields: [endorsements.endorserId],
    references: [users.id],
    relationName: "endorsementAuthor",
  }),
  match: one(matches, { fields: [endorsements.matchId], references: [matches.id] }),
  scores: many(endorsementScores),
  traits: many(endorsementTraits),
}));

export const usersRelations = relations(users, ({ many }) => ({
  bookings: many(bookingContracts),
  endorsementsReceived: many(endorsements, { relationName: "endorsementSubject" }),
  endorsementsGiven: many(endorsements, { relationName: "endorsementAuthor" }),
  // …one entry per foreign key that points at users
}));
```

### 10.1 Schema Notes

- **One club per player** — enforced by the unique constraint on `clubMemberships.userId`. Postgres rejects a second membership insert with a unique violation (`23505`) whatever the application layer checked first, and the API maps that to `409`.
- **Chat room bootstrap** — when a Club is created, the service layer creates a `ChatRoom` row (type `CLUB`, `clubId` set) and a `ChatRoomMember` row for the owner in the same transaction. The global room is a single seeded row (type `GLOBAL`, `clubId` null), created once in the seed script, never re-created.
- **DM room identity** — a Direct Message room (type `DIRECT`) is created on the first message between two users. Before creation, the service checks for an existing `DIRECT` room where both user IDs appear in `ChatRoomMember`. If found, it reuses it; if not, it creates one with both members. This prevents duplicate DM threads.
- **Global room 200-message hard-delete** — enforced in `ChatService.postGlobal()`: after inserting the new message, a second statement `DELETE FROM chat_messages WHERE "roomId" = $globalRoomId AND id NOT IN (SELECT id FROM chat_messages WHERE "roomId" = $globalRoomId ORDER BY "createdAt" DESC LIMIT 200)` runs in the same transaction. Drizzle's builder expresses it in one round-trip — `tx.delete(chatMessages).where(and(eq(chatMessages.roomId, roomId), notInArray(chatMessages.id, newest200)))`, where `newest200` is the `select … orderBy(desc(createdAt)).limit(200)` subquery. Same logic applies to club rooms (`ChatService.postClub()`).
- **Club invite uniqueness** — `unique().on(t.clubId, t.inviteeId, t.direction)` prevents a club from sending a second pending invite to the same player, or a player from submitting a second join request to the same club.
- **Stripe fields** — `stripePaymentIntentId` is a nullable `text` column, only populated for `paymentGateway = STRIPE`. SSLCommerz contracts leave it null. Both fields co-exist on `BookingContract` rather than using a polymorphic table, because the contract model is already the single source of truth for a booking's financial state and a join would add a round-trip on every read.
- **Currency** — all `amount` and price fields are integer BDT. No floats near money, and no minor unit in storage. Gateways are only ever sent `onlineAmount` — the deposit or the full price (§6.6). Amounts are converted only at the adapter boundary: SSLCommerz receives a decimal string (`amount.toFixed(2)`, e.g. `"500.00"`) and Stripe receives integer paisa (`amount * 100`, e.g. `50000`). On the way back, webhook/IPN amounts are converted to integer BDT (`Math.round(Number(total_amount))` for SSLCommerz, `amount_received / 100` for Stripe) and compared against `BookingContract.onlineAmount` before confirming. Refund amounts follow the same conversion. `currency` is retained on `BookingContract` for forward-compatibility but is not user-selectable.
- **Timezone** — every timestamp is `timestamptz` stored in UTC (the `timestamptz()` helper, so no column can opt out by accident). The only `"HH:MM"` fields left are the schedule's opening windows, price bands, and special prices, which are Asia/Dhaka (UTC+6) wall-clock times; the generator turns them into real `startsAt`/`endsAt` instants. `slotDate` and `TeamMembership.matchDate` are Dhaka business days. The 2-hour late-pull-out, 15-minute hold-window, and Epic 9 result-window checks compare stored instants against server UTC `now()`, never client local time — a device with a wrong clock must not be able to dodge a cancellation penalty.
- **Raw SQL uses quoted camelCase column names.** `pgTable("booking_contracts", …)` names the table in snake_case, but each column takes its TS key as its name (the client is created without `casing: "snake_case"`), so raw SQL writes `"slotId"` and `"createdAt"`, never `slot_id`.
- **The partial unique indexes live in the schema.** Drizzle expresses "unique, but only for rows matching a condition" directly — ``uniqueIndex(…).on(…).where(sql`…`)`` — so `drizzle-kit generate` writes all three into the migration like any other index, with no hand-edited SQL. In SQL:

  ```sql
  CREATE UNIQUE INDEX booking_active_slot  ON booking_contracts   ("slotId")               WHERE status IN ('HELD','AWAITING_APPROVAL','CONFIRMED');
  CREATE UNIQUE INDEX one_match_per_day    ON team_memberships    ("playerId", "matchDate") WHERE role <> 'CAPTAIN';
  CREATE UNIQUE INDEX live_slot_start_time ON slot_configurations ("fieldId", "startsAt")   WHERE "isDeleted" = false;
  ```

  - `booking_active_slot` — a slot sells once. The single most important constraint in the database (§6.2).
  - `one_match_per_day` — catches two captains accepting the same player in the same second (Epic 2). Captains are excluded so a booker can still book more than one slot in a day.
  - `live_slot_start_time` — the daily slot job can run twice without duplicating slots, while a soft-deleted old slot does not block recreating that time after a schedule edit. The generator also skips any new slot that would overlap a held, booked, or hand-edited slot (Epic 3).

- **Soft delete is enforced by one repository layer**, not by remembering `isDeleted = false` at every call site. Drizzle has no query middleware, so `apps/api` reads and deletes soft-deletable tables only through a `SoftDeleteRepository` that adds `eq(table.isDeleted, false)` to every query and turns `delete` into an update of `isDeleted`/`deletedAt`. Admin restore flows call its explicit `withDeleted()` variants, which makes every bypass greppable.
- **Review eligibility** — reviews are for venues only; feedback on players is an `Endorsement` (Epic 10). A player can review a venue while they have a match there in their history (Epic 9, Rate the turf). `unique().on(t.authorId, t.venueId)` keeps it to one review per player per venue: editing updates that row, and writing again after deleting restores it rather than creating a second one.
- **One team per booking** — `Team.bookingContractId` is unique. The team and its `CAPTAIN` membership are created in the same transaction that confirms the booking. A booking's slot never changes, so `Team.slotId`/`fieldId` and `TeamMembership.matchDate` are safe copies.
- **Match-log pruning** — removing a player's oldest unpinned `MatchLogEntry` never touches their `PlayerProfile` counters. When a `Match` has no entries left it is hard-deleted with its submissions, stats, and votes (cascade); endorsements, reviews, and notifications that pointed at it keep their rows with `matchId` set to null.
- **Stored ratings** — `PlayerAttribute.value` and `PlayerProfile.overallRating` are stored results of the Epic 10 calculation, refreshed when an endorsement is added or removed, when an admin changes rating settings, and by the daily 2-year sweep. Ratings per position are computed on read from those values and the `PositionWeight` rows.
- **Notification targets** — `relatedTeamId`, `relatedMatchId`, `relatedClubInviteId`, and `relatedChatRoomId` use `onDelete: "set null"`, because club invites and matches are hard-deleted by design and a notification must not block that.

### 10.2 Shared Contracts — `packages/contracts`

This package replaces the old hand-maintained `lib/api-types.ts`. That file had to be updated by hand every time the database schema changed, which means it was one distracted afternoon away from lying.

**Zod schemas are now the single definition.** TypeScript types are inferred from them rather than declared alongside them, so the type and the validator cannot disagree:

```typescript
// packages/contracts/src/schemas/booking.ts
import { z } from "zod";

export const createBookingInput = z.object({
  slotId: z.string().uuid(),
  notes: z.string().max(500).optional(),
});

// The type is DERIVED. There is no second declaration to drift.
export type CreateBookingInput = z.infer<typeof createBookingInput>;

export const bookingStatus = z.enum([
  "HELD",
  "PENDING",
  "AWAITING_APPROVAL",
  "CONFIRMED",
  "CANCELLED",
  "COMPLETED",
]);

export const bookingResponse = z.object({
  id: z.string().uuid(),
  slotId: z.string().uuid(),
  teamId: z.string().uuid().nullable(), // the team created on confirmation (Epic 2); null while HELD
  status: bookingStatus,
  amount: z.number().int(), // integer BDT — never a float
  onlineAmount: z.number().int().nullable(), // deposit or full price charged online; null before checkout (§6.6)
  currency: z.literal("BDT"),
  paymentStatus: z.enum([
    "UNPAID",
    "PENDING",
    "DEPOSIT_PAID",
    "PAID",
    "REFUND_PENDING",
    "REFUNDED",
  ]),
  refundStatus: z.enum(["NONE", "REQUESTED", "SUCCEEDED", "FAILED"]),
  kickoffTimestamp: z.string().datetime(), // ISO-8601 UTC
  createdAt: z.string().datetime(),
});

export type BookingResponse = z.infer<typeof bookingResponse>;
```

One schema object, three enforcement points:

| Consumer         | Usage                                                               |
| ---------------- | ------------------------------------------------------------------- |
| `apps/api` REST  | `@Body({ schema: createBookingInput })` on the controller parameter |
| `apps/api` tRPC  | `.input(createBookingInput)` on the procedure                       |
| `apps/web` forms | `zodResolver(createBookingInput)` in React Hook Form                |

The browser gets instant field-level validation and the server independently re-validates — client validation is UX, never a security boundary — but the _rules_ are written once.

On REST the schema rides on the parameter decorator, and Nest 12's built-in `StandardSchemaValidationPipe`, registered globally (§1.4), enforces it. Zod implements Standard Schema, so there is no hand-written `ZodValidationPipe` to maintain. Nest 12 also feeds the same schemas into OpenAPI generation, so the Swagger UI at `/docs` (§20) documents exactly what the pipe enforces.

**Domain event payloads** live in `packages/contracts/src/events/` and are the contract between NestJS and the Go realtime gateway. Go cannot import a Zod schema, so these are the one place where a second representation is unavoidable: the Zod schemas generate JSON Schema at build time, and Go structs are generated from that. The generation step runs in CI, so a payload change that is not mirrored fails the build rather than surfacing as a silently-dropped field at runtime.

---

## 11. API Reference

### 11.1 Two Surfaces, One Service Layer

| Surface                | Path      | Consumers                                               |
| ---------------------- | --------- | ------------------------------------------------------- |
| **REST** `[REQUIRED]`  | `/api/*`  | Server Component reads, SSLCommerz IPN, future partners |
| **tRPC** `[EXTENSION]` | `/trpc/*` | The Next.js app's own authenticated screens             |
| **gRPC** `[EXTENSION]` | internal  | `apps/realtime` → `apps/api`                            |

All three are **transports**. Each parses input, calls a service method, and returns. Business logic exists exactly once, in the service layer — `*.service.ts` and the pure `*.rules.ts` modules it calls (§14.4). This is why there is no duplication to keep in sync — there is nowhere for logic to be duplicated _to_.

### 11.2 Response Envelope `[REQUIRED]`

```json
{ "success": true, "message": "Booking confirmed successfully", "data": {} }
```

Produced globally by `ResponseEnvelopeInterceptor` on success and `AllExceptionsFilter` on error. No controller ever constructs it by hand. The one exception is the manager's CSV export (§11.8), which is a file download rather than JSON. Failures set `success: false`, `data: null`, and add an `errors` array for field-level validation detail — built by the validation pipe's `exceptionFactory` (§1.4), one entry per Standard Schema issue (`path`, `message`). The envelope is REST-only: `/trpc` sits outside Nest's interceptors and filters, so tRPC answers in its own format.

Status codes: `400` validation · `401` unauthenticated · `403` forbidden / wrong role / frozen account · `404` not found · `409` conflict (slot taken, duplicate email) · `422` business-rule violation · `429` rate-limited · `500` unexpected.

### 11.3 Guard Conventions

- **`JwtAuthGuard`** — verifies signature and expiry, then loads current `accountStatus` from Postgres. `401` invalid/expired, `403` frozen/banned.
- **`RolesGuard`** — reads `@Roles(...)` on the handler, `403` on mismatch.
- **`EmailVerifiedGuard`** — booking, hosting, and application endpoints only.
- **Ownership** is checked in the service, not a guard, because the entity is already loaded there and a guard would have to fetch it twice.
- Public routes are marked `@Public()`.

### 11.4 Auth — `/api/auth`

| Method | Path                           | Auth           | Description                                           |
| ------ | ------------------------------ | -------------- | ----------------------------------------------------- |
| POST   | `/register`                    | Public         | Create user (bcrypt cost 12), send verification email |
| POST   | `/login`                       | Public         | Verify credentials, issue token pair                  |
| POST   | `/refresh`                     | Refresh cookie | Rotate; reuse detection revokes the family            |
| POST   | `/logout`                      | requireAuth    | Revoke refresh token, clear cookie                    |
| POST   | `/verify-email`                | Public         | Consume verification token                            |
| POST   | `/forgot-password`             | Public         | Issue reset token (rate-limited 5/15min)              |
| POST   | `/reset-password`              | Public         | Consume token, re-hash, revoke all refresh tokens     |
| GET    | `/google` · `/google/callback` | Public         | OAuth with account linking `[EXTENSION]`              |

### 11.5 Players — `/api/players`

| Method | Path                          | Auth                     | Description                                                                                                                                                                                                |
| ------ | ----------------------------- | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/`                           | Public                   | List / search — status, position, difficulty tier, paginated                                                                                                                                               |
| GET    | `/:id`                        | Public                   | Profile with attributes and endorsement counts                                                                                                                                                             |
| POST   | `/`                           | requireAuth (self, once) | Create `PlayerProfile` + 6 `PlayerAttribute` rows                                                                                                                                                          |
| PATCH  | `/:id`                        | requireAuth (self)       | Mutable fields only (positions, height, weight, …); frozen attribute values rejected                                                                                                                       |
| POST   | `/:id/endorsements`           | requireAuth              | Endorse (Epic 10) — body: `matchId`, `overall`, six scores, traits, optional `comment`, `isAnonymous`. `422` unless both played that accepted match and the caller has not yet endorsed this player for it |
| GET    | `/:id/endorsements`           | Public                   | Endorsements with approved comments; anonymous ones without the endorser                                                                                                                                   |
| PUT    | `/:id/locked-position`        | requireAuth (self)       | Lock a preferred position, or clear the lock with `null`                                                                                                                                                   |
| GET    | `/:id/analytics`              | Public                   | Radar + match history aggregates                                                                                                                                                                           |
| GET    | `/:id/match-log`              | Public                   | Match log (Epic 9) — pinned first, then accepted results and Played for fun                                                                                                                                |
| PUT    | `/:id/match-log/:entryId/pin` | requireAuth (self)       | Pin an entry — `422` when 5 are already pinned                                                                                                                                                             |
| DELETE | `/:id/match-log/:entryId/pin` | requireAuth (self)       | Unpin — the entry rejoins the 20-most-recent list                                                                                                                                                          |
| DELETE | `/:id`                        | self or admin            | Soft delete                                                                                                                                                                                                |

### 11.6 Venues — `/api/venues`

| Method | Path             | Auth              | Description                                        |
| ------ | ---------------- | ----------------- | -------------------------------------------------- |
| GET    | `/`              | Public            | `/explore` — search, filter, sort, cursor-paginate |
| GET    | `/:id`           | Public            | Details                                            |
| GET    | `/:id/analytics` | Public            | Peak-hours bar + rating distribution               |
| POST   | `/`              | role TURF_MANAGER | Create venue                                       |
| PATCH  | `/:id`           | owner or admin    | Update — including `minDepositPercent` and `autoApproveBookings` (§6.6–§6.7) |
| DELETE | `/:id`           | owner or admin    | Soft delete                                        |

### 11.7 Schedule & Slots

Routine slots are never created by hand — the rolling generator builds them from the schedule (Epic 3). The only manual create is a one-off slot.

| Method | Path                                    | Auth           | Description                                                                                                     |
| ------ | --------------------------------------- | -------------- | --------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/venues/:venueId/schedule`         | owner or admin | Opening windows, price bands, slot length, days generated and shown, closures                                   |
| POST   | `/api/venues/:venueId/schedule/preview` | owner          | One-week preview of a draft schedule, with bands and unused minutes — writes nothing                            |
| PUT    | `/api/venues/:venueId/schedule`         | owner          | Save the schedule, slot length, and days generated and shown; rebuilds future un-edited `AVAILABLE` slots       |
| POST   | `/api/venues/:venueId/closures`         | owner          | Close a date or range; returns any bookings inside it for cancellation (§6.4)                                   |
| DELETE | `/api/venues/:venueId/closures/:id`     | owner          | Reopen; slots in the horizon are rebuilt immediately                                                            |
| GET    | `/api/venues/:venueId/price-rules`      | owner or admin | Special prices (Epic 3)                                                                                         |
| POST   | `/api/venues/:venueId/price-rules`      | owner          | Add a special price — one date, a date range, or always; reprices matching available slots                      |
| DELETE | `/api/venues/:venueId/price-rules/:id`  | owner          | Remove it; matching available slots fall back to the next price that applies                                    |
| GET    | `/api/venues/:venueId/slots`            | Public         | Availability grid — filter by date range and `timeType`; players see only the days the manager shows            |
| POST   | `/api/venues/:venueId/slots`            | owner          | One-off slot outside the schedule — marked `isOverridden`; `409` if it overlaps                                 |
| GET    | `/api/slots/:id`                        | Public         | Single slot                                                                                                     |
| PATCH  | `/api/slots/:id`                        | owner or admin | Promo / block — sets `isOverridden`; `409` on a held or booked slot. Price changes go through special prices    |
| PATCH  | `/api/slots/bulk`                       | owner or admin | The same edit applied to a selected set of slot IDs; held or booked ones are skipped and listed in the response |
| DELETE | `/api/slots/:id`                        | owner or admin | Soft delete — `409` on a held or booked slot                                                                    |

### 11.8 Bookings — `/api/bookings`

| Method | Path                  | Auth                            | Description                                                                                        |
| ------ | --------------------- | ------------------------------- | -------------------------------------------------------------------------------------------------- |
| GET    | `/`                   | requireAuth                     | Caller's bookings, scoped by role                                                                  |
| GET    | `/export`             | role TURF_MANAGER               | CSV of bookings at the caller's venues for a date range — `text/csv`, outside the envelope (§11.2) |
| GET    | `/:id`                | booker, venue manager, or admin | Single contract                                                                                    |
| POST   | `/`                   | player + verified               | **Atomic slot claim** → `HELD` contract (§6.2)                                                     |
| POST   | `/:id/detect-gateway` | booker                          | Recommend `SSLCOMMERZ` or `STRIPE` (§6.5)                                                          |
| POST   | `/:id/checkout`       | booker                          | Initiate the chosen gateway for the deposit or the full price (`paymentOption`, §6.6) — SSLCommerz `GatewayPageURL` or Stripe `clientSecret` (§6.5) |
| POST   | `/ipn`                | Public (server-to-server)       | **Idempotent** — validate `val_id`, confirm (§6.3)                                                 |
| PATCH  | `/:id/cancel`         | booker or venue manager         | Refund-gated state machine (§6.4); dissolves the booking's team                                    |
| PATCH  | `/:id/approval`       | venue manager                   | Approve or reject a paid booking awaiting approval (§6.7) — `422` once `approvalDeadlineAt` has passed |
| PATCH  | `/:id/balance`        | venue manager                   | Optional — mark a deposit booking's at-venue balance received (`balanceCollectedAt`, §6.6)        |
| POST   | `/:id/report`         | venue manager                   | Report the booking's captain or team to admins — creates a `USER_REPORT` `AdminAlert` (§5.7)      |
| DELETE | `/:id`                | admin                           | Soft delete — record cleanup only                                                                  |

`POST /api/bookings/ipn` is the highest-risk endpoint in the system: unauthenticated by necessity, mutates payment state, and is delivered at least once. It validates independently against SSLCommerz rather than trusting the payload, is keyed for idempotency, and always returns `200` on a duplicate so the gateway stops retrying.

### 11.9 Teams, Reviews, Notifications, Admin

**`/api/teams`** — a team is created automatically when its booking is confirmed (Epic 2), so there is no public create. `GET /` powers the Difficulty Sorting Ladder (recruiting teams only); `GET /:id`; `PATCH /:id` (captain — name, recruiting toggle); `PUT /:id/vice-captains` (captain — up to 2 roster members, until kickoff). `POST /:id/requests` creates a join request (player) or an offer (captain only). `PATCH /:id/requests/:requestId` accepts or declines — the captain or a VC for join requests, the invited player for offers; accepting creates the `TeamMembership` and invalidates the player's other pending requests and offers for that day in the same transaction. `DELETE /:id/members/me` withdraws (cooldown and late-pull-out rules, Epic 2). A team is soft-deleted when its booking is cancelled.

**`/api/reviews`** — venue reviews only; feedback on players is an endorsement (Epic 10). Full CRUD: `POST` creates the caller's review of a venue, or updates it if one exists — one per player per venue. `GET /?venueId=` feeds the rating aggregator. The service checks the author has a match at that venue in their history (§10.1).

**`/api/notifications`** — `GET /` (caller's feed), `PATCH /:id/read`, `PATCH /read-all`.

**`/api/admin`** — `GET/PATCH /alerts` (Dispute Center), `PATCH /users/:id/status` (freeze/limit/ban), `GET /metrics` (platform aggregates), `GET /queues` (Bull Board mount) `[EXTENSION]`. Rating settings (Epic 10): `GET/PUT /rating-settings`; `PUT /position-weights/:position` (`422` unless the six weights sum to 1.00); `/traits` CRUD (retire rather than delete); `GET /endorsements?commentStatus=PENDING` and `PATCH /endorsements/:id/comment` (approve or reject); `DELETE /endorsements/:id` (remove an endorsement; the player is recalculated).

**Public forms** — `POST /api/contact` stores a `ContactMessage` and forwards it to the support inbox through Resend; `POST /api/newsletter` adds a `NewsletterSubscriber` (a repeat sign-up is a no-op). Called from Server Actions, IP-rate-limited at 5/hour.

**Uploads** — `POST /api/uploads/signature` returns a Cloudinary signed-upload payload. The browser uploads directly to Cloudinary; no binary passes through Node and the API secret never leaves the server.

**Webhooks** `[EXTENSION]` — `/api/webhooks/subscriptions` full CRUD, `POST /:id/test` fires a test delivery, `GET /:id/deliveries` returns the attempt log.

### 11.10 Clubs — `/api/clubs`

| Method | Path                        | Auth                                                 | Description                                                                                                               |
| ------ | --------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/`                         | Public                                               | Browse clubs — search by name/tag, filter by privacy (Open only for public), paginated                                    |
| GET    | `/:id`                      | Public                                               | Club profile: name, tag, description, member roster, avg. rating                                                          |
| POST   | `/`                         | Player                                               | Create club — 409 if caller already has a `ClubMembership`                                                                |
| PATCH  | `/:id`                      | Owner                                                | Update name, tag, description, privacy — the tag can change once (sets `tagChangedAt`; `422` after that)                  |
| DELETE | `/:id`                      | Owner                                                | Disband — soft-deletes `Club`, hard-deletes all `ClubMembership` and `ClubInvite` rows                                    |
| GET    | `/:id/members`              | Member                                               | Roster with roles and join dates                                                                                          |
| PATCH  | `/:id/members/:userId/role` | Owner                                                | Promote/demote between ADMIN and MEMBER; cannot demote self                                                               |
| DELETE | `/:id/members/:userId`      | Owner or Admin (co-admin)                            | Kick member — hard-deletes `ClubMembership` and removes from club chat room                                               |
| GET    | `/:id/invites`              | Owner or Club Admin                                  | List pending outbound invites and inbound join requests                                                                   |
| POST   | `/:id/invites`              | Owner or Club Admin                                  | Send invite — body: `{ inviteeId }` — or create join request if caller is a non-member and club is Open                   |
| PATCH  | `/:id/invites/:inviteId`    | Invitee (for INVITED) or Owner/Admin (for REQUESTED) | Accept or decline                                                                                                         |
| GET    | `/search/players`           | Owner or Club Admin                                  | Search players by display name or exact ID for invite targeting — excludes existing members and players already in a club |

**Guard notes:**

- `POST /api/clubs` checks `ClubMembership` uniqueness before inserting; returns `409 You are already a member of a club` if the caller has a row.
- Invite send checks that the target player has no existing `ClubMembership` and no pending invite from this club in the same direction; returns `409` otherwise.

### 11.11 Stripe Webhooks — `/api/stripe/webhook`

| Method | Path                  | Auth                          | Description                                                                                                              |
| ------ | --------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| POST   | `/api/stripe/webhook` | Public (Stripe server→server) | Receives `payment_intent.succeeded`, `payment_intent.payment_failed`, `charge.refunded` — signature-verified, idempotent |

`POST /api/stripe/webhook` is structured identically to `POST /api/bookings/ipn`: public by necessity, mutates payment state, at-least-once delivery. It validates the Stripe-Signature header before reading the body, inserts into `idempotency_keys`, and always returns `200` on a duplicate.

### 11.12 Chat — `/api/chat`

**Global room:**

| Method | Path                 | Auth            | Description                                                            |
| ------ | -------------------- | --------------- | ---------------------------------------------------------------------- |
| GET    | `/global`            | requireAuth     | Latest 200 messages, newest-last. No pagination (rolling buffer)       |
| POST   | `/global`            | Player or Admin | Post message — 403 for Turf Manager                                    |
| DELETE | `/global/:messageId` | Admin           | Soft-delete: sets `isDeleted` true, clears `content`, stores tombstone |

**Club rooms:**

| Method | Path                        | Auth                                    | Description                                           |
| ------ | --------------------------- | --------------------------------------- | ----------------------------------------------------- |
| GET    | `/clubs/:clubId`            | Club member                             | Latest 200 messages for this club room                |
| POST   | `/clubs/:clubId`            | Club member                             | Post message — body: `{ content, onBehalfOfClubId? }` |
| DELETE | `/clubs/:clubId/:messageId` | Club Owner, Club Admin, or Global Admin | Soft-delete with tombstone                            |

**Direct messages:**

| Method | Path               | Auth                                 | Description                                                                                   |
| ------ | ------------------ | ------------------------------------ | --------------------------------------------------------------------------------------------- |
| GET    | `/dm`              | requireAuth                          | List DM threads for caller — ordered by most recent message, includes unread count per thread |
| GET    | `/dm/:userId`      | requireAuth                          | Full message history with a specific user — paginated 20/load, cursor-based                   |
| POST   | `/dm/:userId`      | requireAuth (permission matrix §8.3) | Send DM — creates room on first message; 403 if permission matrix forbids this direction      |
| PATCH  | `/dm/:userId/read` | requireAuth                          | Mark all messages in this thread as read; clears the unread badge for this thread             |

**Rate limiting:** global room posts at 1/2 s per user; DM sends at 10/min per sender — both Redis-keyed via `@nestjs/throttler`.

### 11.13 Matches — `/api/matches`

| Method | Path               | Auth                                 | Description                                                                                                                                     |
| ------ | ------------------ | ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/:id`             | participant or admin                 | Match card data, result status, the submission being voted on, and the caller's vote                                                            |
| POST   | `/:id/result`      | captain or VC with access (Epic 9)   | Submit or resubmit — body: `{ homeScore, awayScore, playerStats[] }`. `422` when the caller's window has closed or the one resubmission is used |
| PUT    | `/:id/result/vote` | participant other than the submitter | Body: `{ value: 'UP' \| 'DOWN' }` — upserts the caller's vote while the window is open                                                          |

**Guard notes:**

- Submission access is evaluated on the request: the caller is the captain or a VC, the match is `AWAITING_RESULT` or `AWAITING_RESUBMISSION`, `now()` is before `resultWindowClosesAt`, and the caller has not been on the roster of a match that kicked off after `resultWindowOpenedAt`.
- `playerStats` may only name players on the match's roster.

### 11.14 tRPC Router Shape `[EXTENSION]`

```typescript
// apps/api/src/trpc/app.router.ts
export const appRouter = router({
  auth: authRouter, // me, updateProfile
  players: playersRouter, // list, byId, update, endorse, endorsements, lockPosition, analytics, matchLog, pin, unpin
  venues: venuesRouter, // list, byId, create, update, remove, analytics
  schedule: scheduleRouter, // get, preview, save, addClosure, removeClosure, priceRules, addPriceRule, removePriceRule
  slots: slotsRouter, // listByVenue, byId, createOneOff, updateInline, bulkUpdate, remove
  bookings: bookingsRouter, // list, byId, claim, detectGateway, checkout, cancel
  teams: teamsRouter, // list, byId, update, setViceCaptains, request, respond, withdraw
  matches: matchesRouter, // byId, submitResult, vote
  reviews: reviewsRouter,
  notifications: notificationsRouter,
  clubs: clubsRouter, // list, byId, create, update, disband, members, setRole, kick, invites, invite, respond, searchPlayers
  chat: chatRouter, // global, postGlobal, club, postClub, dmThreads, dmHistory, sendDm, markRead, deleteMessage
  admin: adminRouter, // alerts, users, metrics, ratingSettings, positionWeights, traits, moderateComment, removeEndorsement
});

export type AppRouter = typeof appRouter; // ◄── the only thing apps/web imports
```

```typescript
// apps/web — fully typed, no codegen, no generated client to keep in sync
const { data, isLoading } = trpc.venues.byId.useQuery({ id });
const claim = trpc.bookings.claim.useMutation({
  onSuccess: () => utils.slots.listByVenue.invalidate({ venueId }),
});
```

Three tRPC procedure types mirror the guards: `publicProcedure`, `protectedProcedure` (auth + accountStatus check), and `roleProcedure(...)`. They are the only enforcement on `/trpc`: the router is mounted with tRPC's Express adapter outside Nest's router (§1.4), so `JwtAuthGuard` and `RolesGuard` never run there.

---

## 12. Realtime Architecture `[EXTENSION]`

### 12.1 Event Flow

```text
 NestJS                                          Go / Fiber            Browser
   │                                                  │                   │
   ├─ tx { UPDATE booking; UPDATE slot;               │                   │
   │       INSERT outbox_events }                     │                   │
   │           │ commits atomically                   │                   │
   │           ▼                                      │                   │
   ├─ outbox-relay (BullMQ, ~1s)                      │                   │
   │           │                                      │                   │
   │           └─► XADD turfifa:events ──────────────►│  consumer group   │
   │                                                  │  (at-least-once,  │
   │                                                  │   replay on       │
   │                                                  │   restart)        │
   │                                                  ├─ route to room    │
   │                                                  │  venue:{id}       │
   │                                                  └──── WS push ─────►│
   │                                                                      │
   │◄──── gRPC: ResolveSocketPermissions ─────────────┤   (on connect)    │
   │◄──── gRPC: GetRosterSnapshot ────────────────────┤   (on room join)  │
```

### 12.2 Design Decisions

- **Rooms, not broadcast.** Clients subscribe to `venue:{id}`, `team:{id}`, or `user:{id}`. A slot changing at one venue must not wake every connected client.
- **Auth verified locally.** The gateway holds the JWT public key and verifies the access token itself on connect. No network hop per connection.
- **The gateway owns no state worth losing.** Restarting drops connections; clients reconnect with exponential backoff and refetch through React Query. Because the Redis Streams consumer group tracks its position, events published during a restart are replayed rather than lost.
- **Push carries the fact, not the data.** A message says "slot X changed"; the client invalidates the relevant React Query key and refetches. Pushing full entity payloads would create a second cache with a second update path — and the bugs that follow are exactly the kind that only appear in production.
- **Presence is ephemeral** — Redis sets with TTL, keyed by room. Losing it on restart is acceptable and it self-heals as clients heartbeat.

### 12.3 Why This Boundary

Go was chosen here rather than for an arbitrary CRUD module because the fit is specific: thousands of mostly-idle connections is a goroutine-per-connection problem, and the goroutine scheduler is what Go exists for. Just as importantly, the service **owns no business rules**, so it can be reasoned about, deployed, restarted, and scaled entirely independently of the control plane. The coupling is one-directional and asynchronous. There is no distributed transaction anywhere in this design, and that is deliberate — a two-service saga across a payment flow would be far more impressive to draw than to operate.

---

## 13. Observability `[EXTENSION]`

### 13.1 Tracing

OpenTelemetry in NestJS, the `otel` SDK in Go. Context propagates through HTTP headers, BullMQ job metadata, and Redis Stream message fields, so a single booking renders as one connected trace. In Nest, `@opentelemetry/auto-instrumentations-node` covers HTTP, Express, `pg`, and `ioredis`; application spans such as `protectedProcedure`, `BookingService.claimSlot`, and `db.transaction` below are opened with `tracer.startActiveSpan()`. Its NestJS instrumentation supports `@nestjs/core` only below 12, so a small global interceptor opens one span per REST handler in its place:

```text
POST /trpc/bookings.claim            ──────────────────────────  142ms
├─ protectedProcedure                 ──                            4ms
│  └─ SELECT users                    ─                             3ms
├─ BookingService.claimSlot           ────────────────────         96ms
│  ├─ db.transaction                  ───────────────────          91ms
│  │  ├─ UPDATE slot_configurations   ────────                     31ms
│  │  ├─ INSERT booking_contracts     ──────                       28ms
│  │  └─ INSERT outbox_events         ────                         19ms
└─ [async] outbox-relay               ─────                       +840ms
   └─ redis.xadd                      ──                             6ms
      └─ [realtime-go] fanout         ────                          12ms
         └─ ws.push venue:a3f…        ─                              2ms
```

That trace crossing a language boundary is the artifact worth screenshotting.

### 13.2 Metrics & Logs

- **Prometheus** — RED metrics (rate, errors, duration) on the booking path; `slot_claim_conflicts_total` counts lost races, which is the direct measure of contention; queue depth and job failure rate per queue; WebSocket connection and room counts.
- **Pino** structured JSON logs with a correlation ID injected by middleware and propagated across services. Every log line for one user action is greppable by a single ID.
- **Grafana** dashboards for the booking funnel, queue health, and realtime connections; alerts on queue depth, refund failure rate, and outbox lag.

---

## 14. Testing

The suite exists to prove that the three facts in §1.1 hold under pressure: a slot sells exactly once; a payment webhook that arrives twice, late, or never still leaves the books correct; and every rule in Epics 1–10 does what its section says. The scenario lists below are the requirement. Coverage percentages are secondary.

Unit, contract, integration, concurrency, and component tests are `[REQUIRED]` and ship with Phase 1, because the code they guard ships with Phase 1: the atomic claim, the IPN handler, and the refund gate are live from launch. Playwright E2E, worker, and realtime tests are `[EXTENSION]` and arrive with the code they test.

### 14.1 Tooling

One runner, Vitest, covers every TypeScript package (§1.4). Go uses its own toolchain.

| Package                             | Runner                  | Libraries                                                                                                       |
| ----------------------------------- | ----------------------- | --------------------------------------------------------------------------------------------------------------- |
| `apps/api`, `apps/worker`           | Vitest + `unplugin-swc` | `@nestjs/testing`, Supertest, Testcontainers (`@testcontainers/postgresql`, `@testcontainers/redis`), fast-check |
| `packages/contracts`, `packages/db` | Vitest                  | fast-check                                                                                                      |
| `apps/web`                          | Vitest (jsdom)          | React Testing Library, `@testing-library/user-event`, `@testing-library/jest-dom`, MSW                          |
| End-to-end                          | Playwright              | —                                                                                                               |
| `apps/realtime` `[EXTENSION]`       | `go test`               | testify, testcontainers-go                                                                                      |

Coverage uses `@vitest/coverage-v8`. Lint adds `@vitest/eslint-plugin`, so a committed `.only` fails the build.

**Why `unplugin-swc`.** Nest's dependency injection reads constructor parameter types from decorator metadata, and Vite's default TypeScript transform does not reliably emit it. Without that metadata every injected service resolves to `undefined`. Nest's own Vitest recipe swaps in SWC through `unplugin-swc`, and `apps/api` and `apps/worker` do the same. `apps/web` and the packages keep Vite's default.

```ts
// apps/api/vitest.config.ts
import swc from "unplugin-swc";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [swc.vite({ module: { type: "es6" } })], // emits the decorator metadata Nest's DI reads
  test: {
    coverage: {
      provider: "v8",
      include: ["src/**/*.rules.ts"],
      thresholds: { lines: 90, branches: 90 }, // §14.11
    },
    projects: [
      { extends: true, test: { name: "unit", include: ["src/**/*.spec.ts"] } },
      {
        extends: true,
        test: {
          name: "integration",
          include: ["test/**/*.int.spec.ts", "test/**/*.race.spec.ts"],
          globalSetup: ["test/setup/containers.ts"],
          testTimeout: 30_000,
        },
      },
    ],
  },
});
```

### 14.2 Levels, Phases & Locations

| Level                                | Scope                                                   | Location                                             | Runs     |
| ------------------------------------ | ------------------------------------------------------- | ---------------------------------------------------- | -------- |
| **Unit** `[REQUIRED]`                | Pure domain rules (§14.4)                               | `apps/api/src/**/*.rules.spec.ts`, beside the rule   | Every PR |
| **Contract** `[REQUIRED]`            | Zod schemas against fixtures and live responses (§14.5) | `packages/contracts/src/**/*.spec.ts` + integration  | Every PR |
| **Integration** `[REQUIRED]`         | HTTP → service → real Postgres + Redis (§14.6)          | `apps/api/test/**/*.int.spec.ts`                     | Every PR |
| **Concurrency** `[REQUIRED]`         | Races against the integrity constraints (§14.7)         | `apps/api/test/**/*.race.spec.ts`                    | Every PR |
| **Component** `[REQUIRED]`           | Interactive UI that carries a rule (§14.8)              | `apps/web/src/**/*.test.tsx`, beside the component   | Every PR |
| **E2E — fake gateway** `[EXTENSION]` | Full journeys in a browser (§14.9)                      | `apps/web/e2e/`                                      | Every PR |
| **E2E — sandbox** `[EXTENSION]`      | Real SSLCommerz and Stripe sandboxes on staging (§14.9) | `apps/web/e2e/sandbox/`                              | Nightly  |
| **Worker & realtime** `[EXTENSION]`  | BullMQ processors, outbox relay, Go gateway (§14.10)    | `apps/worker/test/`, `apps/realtime/**/*_test.go`    | Every PR |

### 14.3 Ground Rules

- **Mock at the process boundary, never inside it.** Tests replace only what leaves the process or depends on the caller's network: SSLCommerz, Stripe, Resend, and the GeoLite2 lookup (every Supertest request comes from `127.0.0.1`). Each sits behind its own injectable provider, so `overrideProvider()` can swap it. Postgres and Redis are never mocked, because a mocked database cannot run a conditional `UPDATE`, enforce a partial unique index, or overlap two transactions — the three things §6.2 relies on.
- **No rollback-per-test.** Wrapping each test in a transaction that rolls back hides the behaviour under test: the code opens its own `db.transaction()`, and the concurrency tests need separate connections that really commit. Isolation comes from a database per test file instead (§14.6).
- **Time is an input.** Rules take `now` as a parameter, and application code reads the time only from an injected `Clock`, never `new Date()`, so a unit test can pin the exact moment. Integration tests keep the real clock, because SQL compares against Postgres's `now()` (§6.2) and a faked application clock would disagree with it. They move the _data_ instead: a hold created 16 minutes ago, a result window opened 8 days ago.
- **Each test builds its own world.** Data comes from factories in `apps/api/test/factories/` (`createVerifiedPlayer()`, `createVenueWithSchedule()`, `createAvailableSlot({ startsAt })`), never from the dev seed. A seed change then cannot break a test, and tests run in any order and in parallel. The seed gets one test of its own: it runs cleanly on an empty database, and the demo credentials log in (§20).
- **Assert the outcome, not just the response.** A `200` on cancel proves little. The test also reads back the booking's status, the slot's lifecycle, and any `AdminAlert` or `Notification` the rule says must exist.
- **Spec examples are fixtures.** Every worked example in this document — "10 slots · 40 min unused" (Epic 3), the striker's 94 (Epic 10), "3 up and 2 down is accepted" (Epic 9) — appears as a test. When the code and an example disagree, one of them is wrong, and the failing test forces the decision.
- **Every bug fix lands with the test that would have caught it** — one that fails without the fix.
- **A flaky test is a bug.** Fix it or delete it; never retry it until it passes (§14.9).

### 14.4 Unit Tests — Domain Rules `[REQUIRED]`

Pure rules live in `*.rules.ts` files beside the service that uses them: `schedule/slot-generation.rules.ts`, `bookings/refund.rules.ts`, `ratings/rating.rules.ts`. A rules file imports nothing from Nest, Drizzle, Redis, or the clock — inputs in, decision out. The service loads the data, calls the rule, and writes the result. That split is what makes the rules cheap to test exhaustively: thousands of cases in milliseconds, with no containers.

Required scenarios. Each entry is at least one test, and every boundary is tested on both sides:

| Rule                         | Must cover                                                                                                                                                                                                                                                                                                                                                                         |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Slot generation (Epic 3)     | `floor((close − open) / length)` slots per window; the leftover is reported, never rounded (07:00–23:00 at 90 min → 10 slots, 40 min unused); several windows in one day; a closing time before the opening time runs past midnight and stays on the opening day's grid; Dhaka wall-clock → UTC instants (UTC+6, no DST); no generated slot overlaps a kept held, booked, or hand-edited slot |
| Time-type classification     | Every edge: 04:59 Night / 05:00 Morning, 11:59 / 12:00, 16:59 / 17:00, 19:59 / 20:00; Night wraps midnight; price bands never change a slot's type                                                                                                                                                                                                                                    |
| Price precedence (Epic 3)    | One date > date range > always > band price; between two rules of the same kind, the newer wins; the weekend band price applies on Friday and Saturday only; a slot takes the band its _start_ falls in                                                                                                                                                                              |
| Difficulty ladder (Epic 2)   | Every tier edge (69/70, 74/75, 79/80, 84/85, 89/90, 95/96); Superstar ranks from 96 Gold to 100 Champion                                                                                                                                                                                                                                                                            |
| Rating engine (Epic 10)      | The running average `(Aₚ × Nₚ + E) / (Nₚ + 1)`; endorsements older than 2 years drop out; the self-rating counts as the first endorsement and stands alone when nothing newer exists; going above 95 needs 10 _distinct_ endorsers (9 → capped at 95, and one endorser twice counts once); position ratings round to the nearest whole number; a locked position stays first; the trait score is strength ticks − weakness ticks, shown as a strength at 10 or more and as a weakness at −25 or less (test 9/10 and −24/−25), at most 5 per side, with a tie for the last place going to more ticks on that side and then A–Z; input outside 40–100 snaps to the nearest bound |
| Position weights (Epic 10)   | Every default row sums to 1.00; a row that does not is rejected (`422`, §11.9)                                                                                                                                                                                                                                                                                                      |
| Self-ratings (Epic 1)        | Capped at 40–95; frozen once any endorsement exists                                                                                                                                                                                                                                                                                                                                 |
| Vote rule (Epic 9)           | No votes → accepted; 3 up / 2 down → accepted (exactly 60%); a single down vote → disputed; only one resubmission                                                                                                                                                                                                                                                                  |
| Result windows (Epic 9)      | Access ends at the earlier of day 7 and that person's next kickoff; the Sadik / Shakkhor / Srishty example, as written                                                                                                                                                                                                                                                               |
| Cooldowns (Epic 2)           | Withdrawal → 6-hour cooldown; withdrawal within 2 hours of kickoff → `LATE_PULL_OUT`; the roster freezes at kickoff; the captain cannot withdraw                                                                                                                                                                                                                                    |
| Refund policy (§6.4)         | Exactly 6 h before kickoff → full refund minus the fee; 5 h 59 m → no refund, plus cooldown and alert; manager cancel → full refund; platform fault → full refund including the fee                                                                                                                                                                                                 |
| Booking state machine (§6.4) | Every allowed transition, and every disallowed one rejected; a manager cancel is refused while `paymentStatus` is `PAID` or `DEPOSIT_PAID` and `refundStatus ≠ SUCCEEDED`                                                                                                                                                                                                                              |
| Money (§10.1)                | ৳500 → `"500.00"` for SSLCommerz and `50000` for Stripe; an IPN `"500.00"` → 500; a webhook amount that differs from the contract's `onlineAmount` → not confirmed                                                                                                                                                                                                                           |
| Gateway detection (§6.5)     | BD with no international flag → SSLCommerz; non-BD, or a Stripe preference → Stripe; an explicit override wins                                                                                                                                                                                                                                                                     |
| Match history (Epic 9)       | Keeps the 20 most recent plus up to 5 pinned; an unpinned match rejoins the 20; a match whose result is in progress is never pruned                                                                                                                                                                                                                                               |
| Hold window (§6.2)           | Exactly 15 minutes: a payment validated at 14 m 59 s confirms; at 15 m 00 s it is late and refunded in full |
| Deposits (§6.6)              | `ceil(amount × percent / 100)`: ৳1,250 at 30% → ৳375, ৳1,001 at 30% → ৳301; the setting accepts 1–100 and rejects 0 and 101; at 100% there is no deposit option; the balance is `amount − onlineAmount`; refunds cover `onlineAmount` only |
| Approval deadline (§6.7)     | Payment + 9 h, or kickoff if that comes sooner; a decision after the deadline is refused |
| Clubs (Epic 7)               | Tag is 3–5 uppercase letters; roster cap of 30, owner included                                                                                                                                                                                                                                                                                                                     |

**Property-based tests.** Where a rule must hold for every input rather than a handful of examples, fast-check generates the inputs:

- **Slot generation** — slots never overlap, all fall inside their window, the count equals the floor, and the leftover is shorter than one slot.
- **Weights** — setting the overall to _X_ fills all six attributes with _X_ and recalculates back to exactly _X_, for every position and every _X_ from 40 to 100. This is the property the "every row sums to 1.00" rule exists to protect.
- **Price precedence** — the result is always one of the candidate prices, and adding a less specific rule never changes it.
- **Rating average** — always between the smallest and largest counted value.

### 14.5 Contract Tests `[REQUIRED]`

- Every fixture in `packages/contracts/fixtures/` parses with its schema. The same fixtures are the MSW responses in component tests (§14.8), so the browser is never tested against a shape the server cannot send.
- Every integration test that reads a response body parses it with the matching response schema (`bookingResponse.parse(res.body.data)`), and the envelope with the envelope schema. This is the check that catches the API drifting from its own contract; a valid fixture only proves the fixture is valid.
- The JSON Schema → Go struct generation (§10.2) runs in CI and fails on any uncommitted difference. `[EXTENSION]`

### 14.6 Integration Tests `[REQUIRED]`

**The app under test.** `apps/api/src/bootstrap.ts` exports `appOptions` (the `NestFactory` options in §1.4) and `configureApp(app)` (every setup call after it). `main.ts` is three lines on top of those. The test harness builds the app with `Test.createTestingModule({ imports: [AppModule] })`, so providers can be overridden, then calls `createNestApplication(appOptions)`, `configureApp(app)`, and `app.init()`, and hands `app.getHttpServer()` to Supertest. Route order, body parsing, and raw-body capture therefore behave exactly as in production. A test app assembled by hand would drift from `main.ts` the first time someone adds a setup line to one and not the other.

**Databases.** A Vitest `globalSetup` starts one Postgres container and one Redis container per run. Postgres runs the same major version as the Supabase project (16, §1.4). The setup applies the committed migrations with `drizzle-kit migrate` into a template database and passes connection details to tests with `provide()` / `inject()`. Each test file then gets its own database through `CREATE DATABASE … TEMPLATE`, which takes milliseconds, lets files run in parallel, and lets a file do something destructive (such as dropping an index, §14.7) without affecting any other file. Using the committed migrations rather than `drizzle-kit push` matters: an index declared in the schema that never made it into a migration fails here, not in production. Each file also gets its own Redis key prefix for throttler and cache keys, and nothing calls `FLUSHALL`.

**Overridden providers.** `SslcommerzClient`, `StripeClient`, `Mailer` (Resend), and `GeoIpLookup` are replaced with fakes from `apps/api/test/fakes/`, each scriptable per test: validation returns `VALID`, `INVALID`, or a mismatched amount; a refund succeeds or fails; sent email is captured for the test to read. Everything else is real.

**Stripe webhooks** are signed in the test with `stripe.webhooks.generateTestHeaderString({ payload, secret })` and posted as raw bytes, so the real `constructEvent()` call verifies them through `@RawBody()`. Stubbing the signature check would skip the part of §6.5 most likely to break.

Required scenarios:

| Area                           | Must cover                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Auth & sessions (Epic 1)       | Register stores a bcrypt hash (cost 12); login issues the token pair; refresh rotates; replaying a used refresh token revokes the whole family and raises an `AdminAlert`; a frozen user gets `403` on the very next request and cannot refresh; `EmailVerifiedGuard` refuses unverified accounts on booking, hosting, and applying                                      |
| Access control (§11.3)         | A table-driven matrix of every route × every caller (anonymous, unverified player, player, manager, admin) → expected status. The route list comes from the OpenAPI document Nest builds for `/docs` (§10.2), and the test fails on any route missing from the matrix, so no endpoint ships without a decision about who may call it. Ownership: a manager cannot touch another manager's venue, schedule, or slots |
| HTTP layer (§1.4, §11.2)       | `GET /api/bookings/export` is not captured by `/:id`; `PATCH /api/slots/bulk` reaches the bulk handler; success and error envelopes match §11.2, including the `errors` array on a validation failure; the CSV export is `text/csv`, outside the envelope; `/healthz` and `/readyz` return `200`                                                                       |
| Data integrity (§10.1)         | Each partial unique index rejects a direct duplicate insert with `23505`, which the API maps to `409`; captains are exempt from `one_match_per_day`; running the slot job twice creates no duplicates; soft-deleted rows are invisible through `SoftDeleteRepository` and visible through `withDeleted()`; a soft-deleted slot does not block recreating its start time |
| SSLCommerz (§6.1, §6.3)        | The success redirect alone confirms nothing; an IPN posted form-encoded (`.type("form")`) and validated `VALID` confirms the booking and creates its team; `INVALID` changes nothing; a mismatched amount changes nothing; a duplicate IPN returns `200` with the stored response and confirms once; a validated deposit confirms with `DEPOSIT_PAID`; an IPN arriving after the 15-minute hold expired does not confirm, is refunded in full, and raises a `LATE_PAYMENT_REFUND` alert |
| Stripe (§6.5)                  | A tampered body or the wrong secret is rejected; `payment_intent.succeeded` confirms once, even when delivered twice; `payment_intent.payment_failed` releases the slot; `charge.refunded` completes a cancellation; a `payment_intent.succeeded` after the hold expired is refunded in full                                                                                                                                                     |
| Deposits & approval (§6.6–§6.7) | Checkout sends the gateway `onlineAmount`, never `amount`; a venue at 100% offers no deposit; with auto-approval off, a paid booking waits as `AWAITING_APPROVAL` with its slot locked and no team; approve → `CONFIRMED` and a team; reject → full refund, then the slot is released; the sweep refunds a booking left unanswered past `approvalDeadlineAt`; approving after the deadline → `422`; marking a balance received is optional and works only on the manager's own venue; a report creates a `USER_REPORT` alert |
| Refund gate (§6.4)             | A failed refund leaves the booking `REFUND_PENDING`, the slot locked and unsellable, and an `AdminAlert` raised; a manager cancel is refused until the refund succeeds                                                                                                                                                                                                 |
| Hold expiry (§6.2)             | A hold older than 15 minutes is cancelled when the sweep runs: the slot returns to `AVAILABLE` and any Stripe Payment Intent is cancelled                                                                                                                                                                                                                                                                                        |
| Schedule (Epic 3)              | Saving a schedule keeps held, booked, and hand-edited slots; a date closure removes available slots and lists — but does not cancel — paid bookings inside it; a one-off slot that overlaps another → `409`; editing a held or booked slot → `409`                                                                                                                      |
| Teams (Epic 2)                 | Accepting a request invalidates the player's other requests and offers for that Dhaka day in the same transaction; at most 2 VCs; the roster cap follows the format                                                                                                                                                                                                    |
| Matches & ratings (Epics 9–10) | The submitter cannot vote; a submission after the caller's window closed → `422`; `playerStats` naming a non-roster player is rejected; acceptance increments the counters in the same transaction; endorsing before acceptance, or twice for one match, is rejected; `PATCH /api/players/:id` cannot write `selfRating` once an endorsement exists                     |
| Clubs & chat (Epics 7–8)       | A second club membership → `409`; the 31st member is refused; the tag changes once, then `422`; the 201st message deletes the oldest in the same transaction; a Turf Manager posting in the global room → `403`; the DM permission matrix in both directions; a second DM between the same pair reuses the room; posting faster than once per 2 s → `429`            |
| Public forms (§5.5)            | The sixth `POST /api/contact` within an hour from one IP → `429`, with the IP read through `trust proxy` (§1.4)                                                                                                                                                                                                                                                        |

Phase 1's scheduled sweeps (`@nestjs/schedule`) are tested by calling the sweep method directly, never by waiting for its interval.

### 14.7 Concurrency Tests `[REQUIRED]`

These are the most valuable tests in the suite. They are the executable proof that §6.2 works, and the only tests that fail if someone "simplifies" an atomic write into a read-then-write.

```ts
// apps/api/test/bookings/slot-claim.race.spec.ts
it("sells a slot exactly once under 50 parallel claims", async () => {
  const slot = await factories.createAvailableSlot({ startsAt: hoursFromNow(48) });
  const players = await factories.createVerifiedPlayers(50);

  const responses = await Promise.all(
    players.map((player) =>
      request(server).post("/api/bookings").set(authHeader(player)).send({ slotId: slot.id }),
    ),
  );

  expect(responses.filter((r) => r.status === 201)).toHaveLength(1);
  expect(responses.filter((r) => r.status === 409)).toHaveLength(49);
  expect(await db.$count(bookingContracts, eq(bookingContracts.slotId, slot.id))).toBe(1);
});
```

Three details decide whether this test proves anything:

- **Run it twice.** Run it once on the normal schema, and once in a second file that first drops `booking_active_slot` in its own database. On the normal schema the partial index would stop a broken claim and the test would still pass. Without the index, only the atomic claim stands between 50 requests and 50 bookings, so the second run is the one that proves layer 1 works on its own. Before trusting it, rewrite the claim locally as a select-then-update and watch the second run fail.
- **Use 50 different players**, not one player 50 times. Otherwise per-user throttling (§5.5) turns most requests away before they reach the claim, and the test passes without exercising it.
- **Give the database a real connection pool.** The test pool allows at least 10 connections. On a single connection the requests queue one behind another and never overlap, and a read-then-write claim passes.

Other races, tested the same way:

| Race                                                                     | Expected                                               |
| ------------------------------------------------------------------------ | ------------------------------------------------------ |
| Two captains accept the same player for the same Dhaka day               | Exactly one membership; the losing captain gets `409`  |
| The same IPN delivered twice _at the same moment_, not one after another | One confirmation; both responses `200`                 |
| The same Stripe event delivered twice at the same moment                 | One confirmation                                       |
| One player accepts invites from two clubs at once                        | One club membership                                    |
| The 30th and 31st members accept at the same moment                      | The roster stops at 30                                 |
| An IPN validated at the same moment the hold-expiry sweep runs           | Either confirmed with the slot `BOOKED`, or released and refunded — never both |
| A manager approves at the same moment the approval-deadline sweep runs   | Either confirmed or refunded — never both              |
| The slot-horizon job started twice at once                               | No duplicate slots                                     |

### 14.8 Frontend Component Tests `[REQUIRED]`

Component tests cover UI that carries a rule of its own, not every component. Each test renders the real component with React Testing Library and drives it the way a user would with `user-event`. It finds elements by role, label, and text, never by class name or test ID. API calls go to MSW handlers that return the contract fixtures (§14.5).

Must cover:

- **Endorsement form** — the slider and number box stay in sync in both directions; 38 snaps to 40 and 104 to 100; setting the overall fills all six attributes; editing an attribute recalculates the overall with the displayed position's weights; picking a trait turns it into a removable tag and takes it out of the list, removing the tag puts it back, and no trait can be picked as both a strength and a weakness.
- **Registration** — 1–3 positions; ticking "Others" reveals the free-text field; self-ratings outside 40–95 are refused by the shared Zod schema.
- **Schedule wizard** — the preview shows "10 slots · 40 min unused" for the Epic 3 example; overlapping bands and uncovered hours are flagged.
- **Slot calendar** — an optimistic edit rolls back, with an explanation, when the server answers `409`.
- **Promo price** — the base price is struck through beside the discount.
- **Checkout** — offers a deposit only when the venue's minimum is below 100%, and shows the deposit, the balance due at the venue, and the full price.
- **Chat drawer** — a Turf Manager sees the info banner, not an input, on the Global tab; the Club tab is hidden without a membership.
- **Explore filter bar** — changing a filter updates the URL query string, and loading that URL restores the filters.
- **Empty states** — each list named in §5.5 renders its designed empty state, not a bare "No data".

React Testing Library cannot render async Server Components, so the pages built from them (`/`, `/explore`, `/explore/:id`) are covered by Playwright (§14.9). Do not snapshot whole component trees: those snapshots break on every harmless markup change and get re-approved without being read.

### 14.9 End-to-End Tests `[EXTENSION]`

Playwright lives in `apps/web/e2e/`, with a `webServer` entry that starts both `apps/api` and `apps/web`. There are two suites.

**PR suite (fake gateway).** Runs on every pull request against a local stack: a fresh Postgres and Redis, migrated and seeded. The API starts with `PAYMENTS_MODE=fake`, which registers `TestSupportModule` in place of the real gateway and mail clients:

- The fake SSLCommerz client returns a `GatewayPageURL` pointing at a minimal hosted page under `/__test/sslcommerz/:tranId`, with Pay, Fail, and Cancel buttons. Pay posts a form-encoded IPN to `/api/bookings/ipn` exactly as SSLCommerz would, then redirects to the success URL. The real IPN handler, validation call, and idempotency key all run.
- The fake mailer stores outgoing mail and serves it at `/__test/mail?to=`. That is how the test reads the verification link; tokens are stored as SHA-256 hashes, so the database cannot give the link back.

`TestSupportModule` and every `/__test/*` route exist only in fake mode, and the API refuses to start when `PAYMENTS_MODE=fake` and `NODE_ENV=production`.

Journeys:

1. Register → verify email → explore with two filters → book → pay (fake SSLCommerz) → the booking shows as confirmed in My Bookings → cancel 6 h or more before kickoff → refund → the slot is available again.
2. A failed payment leaves the slot `AVAILABLE` and the booking unpaid.
3. Deposit with approval: at a venue with a 30% minimum and auto-approval off, pay the deposit → the booking shows as awaiting approval → the manager approves → it shows as confirmed, with the balance due at the venue. The same journey with a rejection ends in a full refund.
4. Manager: create a venue → schedule wizard → slots appear on `/explore/:id` → set a special price → players see it.
5. Admin freezes a player → the player's next action is refused.
6. Starting from an already-ended match in the E2E seed: submit the result → teammates vote → accepted → endorse a teammate → the rating changes on their profile.

Stripe Elements cannot run without Stripe's servers, so the PR suite covers the SSLCommerz path end to end and the Stripe path only up to the gateway switch. The Stripe webhook itself is still covered on every PR by the integration tests (§14.6).

**Nightly suite (real sandboxes).** Runs against **staging**: a second deployment of `apps/web` and `apps/api` with SSLCommerz sandbox and Stripe test-mode keys and its own Supabase project. It needs a deployment because both gateways must reach the API's webhook endpoints over the public internet. It starts from the seeded demo player, with no email round-trip, and covers two flows:

- Pay with the SSLCommerz sandbox → IPN → confirmed → cancel → sandbox refund.
- Pay with Stripe test card `4242 4242 4242 4242` inside the Elements iframe (`frameLocator`) → webhook → confirmed → cancel → `charge.refunded`.

A nightly failure opens an issue instead of blocking merges, because a sandbox outage is not a code defect.

Rules for both suites:

- Create users and data through the API in `beforeEach`. Only the registration journey registers through the UI.
- Locate elements by role, label, and text: no CSS selectors and no `waitForTimeout`.
- Use `trace: "on-first-retry"` and one retry in CI, run with `--fail-on-flaky-tests`. A retry yields a trace to debug, never a pass.

### 14.10 Worker & Realtime Tests `[EXTENSION]`

- **BullMQ processors** (`apps/worker`) stay thin: each loads the job data and calls a service method, which is tested like any other service against real Postgres. One integration test per queue checks that the job is enqueued with the right delay and options, and that running the same job twice changes nothing the second time. At-least-once delivery (§6.3) means every processor will eventually run twice.
- **Outbox relay** — an event committed with its state change is published; an event whose transaction rolled back never is; a relay crash between publishing and marking an event sent republishes it, and consumers ignore the duplicate.
- **Go gateway** (`apps/realtime`) — `go test` with testify:
  - A connection with an invalid or expired JWT is refused (Fiber's `app.Test()` for the upgrade request).
  - An event for `venue:A` reaches A's subscribers and not B's.
  - Events published while the gateway is down are delivered after it restarts (real Redis via testcontainers-go).
  - The gRPC calls to Nest run against an in-process fake server.
  - The generated event structs round-trip every event fixture from `packages/contracts`.

### 14.11 Coverage

- CI fails when line or branch coverage of the domain rules (`apps/api/src/**/*.rules.ts`) drops below **90%**.
- There is no global threshold. A repo-wide number rewards tests of glue code and markup written to move a percentage, and says nothing about whether the rules that matter are tested.
- Coverage shows which lines ran, not whether anything checked them. The scenario lists in §14.4–§14.10 are the requirement; the threshold only guards against a rule shipping with no tests at all.
- Coverage reports for every package are uploaded as CI artifacts.

### 14.12 Continuous Integration

CI runs on GitHub Actions. Turborepo runs each package's `test` script and caches the result by its inputs, so an unchanged package is not retested.

| Trigger                     | Jobs                                                                                                                                                                                                                                                           | Blocks merge                  |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| Every PR and push to `main` | Typecheck · lint · `drizzle-kit generate` leaves no uncommitted migration · unit, contract, and component tests with the coverage gate · integration and concurrency tests (GitHub's Ubuntu runners include Docker, which Testcontainers uses) | Yes                           |
| Every PR, from Phase 3      | Playwright PR suite (fake gateway), with traces uploaded on failure                                                                                                                                                                                            | Yes                           |
| Nightly                     | Playwright sandbox suite against staging                                                                                                                                                                                                                       | No — a failure opens an issue |

`main` is protected: the blocking jobs must pass before a merge, and deploys (§20) run only from a green `main`.

### 14.13 Running the Suites Locally

```bash
pnpm test        # unit, contract, and component tests in every package (no containers)
pnpm test:int    # apps/api integration and concurrency tests (needs Docker or Podman)
pnpm test:e2e    # Playwright PR suite against a local stack   [EXTENSION]
```

Testcontainers needs a container engine. Docker works as-is. On Podman, the Fedora default, enable the Docker-compatible socket and point Testcontainers at it:

```bash
systemctl --user enable --now podman.socket
export DOCKER_HOST="unix://$XDG_RUNTIME_DIR/podman/podman.sock"
export TESTCONTAINERS_RYUK_DISABLED=true   # only if the Ryuk cleanup container fails to start
```

---

## 20. Desployment & Launch

| Artifact         | Target                                           |
| ---------------- | ------------------------------------------------ |
| `apps/web`       | Vercel — deploys on merge to `main`              |
| `apps/api`       | Railway / Render                                 |
| `apps/worker`    | Railway / Render, separate process `[EXTENSION]` |
| `apps/realtime`  | Railway / Render, separate process `[EXTENSION]` |
| PostgreSQL       | Supabase                                         |
| Redis            | Upstash / Railway                                |
| Traces & metrics | Grafana Cloud                                    |

**Migrations use `drizzle-kit migrate` in CI, never `drizzle-kit push`.** `push` writes schema changes straight into the database with no migration file to review, commit, or replay — fine for a throwaway local database, wrong for Supabase. Author migrations with `drizzle-kit generate`, which diffs the schema against the snapshots committed in `packages/db/drizzle/meta` (no shadow database, no live connection), commit them, let the deploy apply them over `DIRECT_URL`.

_IPv6 caveat:_ Supabase direct connections are IPv6-only unless the IPv4 add-on is enabled. If the API host has IPv4-only egress, point `DIRECT_URL` at the session-mode pooler. Confirm exact connection strings from the Supabase dashboard rather than assembling them from memory — the formats have changed between releases.

**Launch checklist `[REQUIRED]`:**

- [ ] Live frontend URL
- [ ] Live backend API URL with `/healthz` returning 200
- [ ] Public Swagger UI at `/docs`
- [ ] GitHub monorepo link (frontend and backend both inside)
- [ ] Postman collection + environment, committed
- [ ] Demo credentials — player, manager, admin — verified against the deployed backend
- [ ] Seed data with zero placeholder content: real Dhaka addresses, realistic prices and descriptions
- [ ] README with setup, env template, and architecture diagram
- [ ] CI green on `main` — unit, contract, component, integration, and concurrency suites, with the domain-rule coverage gate (§14)

---

## 15. Build Order

Summary:

| Phase                 | Contents                                                                                                                                                                                                                                                                                                                                        | Status            |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| **0 — Foundation**    | Monorepo, `packages/db` + `packages/contracts`, NestJS bootstrap, envelope + filter + pipe, Postgres + Redis, seed, test harness + CI (§14)                                                                                                                                                                                                                              | Prerequisite      |
| **1 — Core**          | 10 modules with CRUD + soft delete, JWT auth + guards, REST + tRPC, React Query wiring, SSLCommerz + Stripe dual-gateway, atomic claim + partial index, weekly schedule + rolling slot calendar, match log + result voting, endorsements + rating engine, Clubs (social layer), Chat polling (Global + Club + DMs), Swagger + Postman, unit + contract + integration + concurrency + component tests (§14), deployed | **◄ LAUNCH LINE** |
| **2 — Skill payload** | Redis caching, BullMQ + Bull Board (incl. club invite expiry job), outbox + idempotency, outbound webhooks, Google OAuth, RTK tactical planner, VS matches (home/away)                                                                                                                                                                          | Upside            |
| **3 — Senior signal** | Go realtime gateway, Redis Streams, gRPC, WebSocket chat (replaces polling), OpenTelemetry → Grafana, Playwright E2E — fake-gateway PR suite + nightly sandbox suite on staging (§14.9)                                                                                                                                                                                             | Upside            |

**The discipline: do not start Phase 2 until Phase 1 is deployed and launched.** A finished Phase 1 with a working URL is worth more than a half-built Phase 3 — real users can use it.

**Phase 1 discipline for the new features:**

- **Clubs** require no deferred infrastructure. Club creation, invite flow, and member management are plain Postgres + NestJS CRUD. Invite expiry in Phase 1 uses `@nestjs/schedule` `@Interval(3600000)` (hourly sweep) to mark `ClubInvite` rows `EXPIRED` where `status = PENDING AND expiresAt < NOW()`. No BullMQ needed until Phase 2.
- **Chat** in Phase 1 is polling-only. `refetchInterval: 5000` via React Query on the active tab. The 200-message rolling buffer, the DM room creation logic, and the permission matrix are all fully functional at launch — only the push delivery mechanism is deferred to Phase 3, where the existing `apps/realtime` Go gateway gains `room:global`, `room:club:{clubId}`, and `user:{id}` subscription topics.
- **Stripe** requires two environment variables (`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`) and the MaxMind GeoLite2 `.mmdb` file (committed as a binary asset under `apps/api/assets/`; the free GeoLite2-Country edition is sufficient for BD vs. non-BD routing). No additional paid services beyond a free Stripe test account are needed to complete Phase 1.
- **Slot calendar** needs no queue in Phase 1. The rolling generator is a daily `@nestjs/schedule` cron, and each run inserts about one day of slots per venue, so it never needs batching or progress reporting.
- **Match log** in Phase 1 runs on one `@nestjs/schedule` sweep every 5 minutes — completing finished bookings, closing vote windows, and closing expired submission windows. Vote emails go through the existing Resend integration. Phase 2 swaps the sweep for delayed BullMQ jobs (Epic 5).
- **Ratings** recalculate in the same request when an endorsement is added or removed. A daily `@nestjs/schedule` sweep drops endorsements that pass the 2-year mark, and an admin settings change runs a one-off recalculation of every player.
