stack: [
      "nodejs", "nestjs",
      "socketio", "graphql",
"postgreSQL", "prisma/drizzle", "zod", "betterAuth",
      "helmet", "multer", "jwt", "stripe", "sslcommerz", "cloudinary", "vercel", "render"
]

# Turfifa — Final PRD (1402-07-23 / 2023-10-15)

**Version 1.0** | Stable release — all amendments, feature additions, and routing decisions incorporated.

---

## 1. Executive Summary

**Turfifa** is an AI-first turf booking platform designed for Bangladesh. It connects turf owners with amateur players, handling turf discovery, booking, multi-gateway payments, and automated scheduling — all while operating on a verified-player rating system and dynamic availability.

### Core Philosophy
- **Trust over turf:** Verified players get lower fees, prioritized bookings, and exclusive features. Unverified players (ghost-riskers) pay premiums and face stricter limits.
- **Zero-touch booking:** AI-driven slot-suggestion and auto-calendar updates eliminate manual double-bookings.
- **Real-time coordination:** Live chat + dynamic pricing ensures immediate responses and fair market value.

### Key Features
- ✅ Player/Turf verification flows (national ID verification + AI-backed ID quality scoring).
- ✅ Dynamic pricing, pay-later/pay-now, multi-gateway payments (Stripe + SSLCommerz).
- ✅ AI slot-suggestion, turf-rating, and dynamic availability management.
- ✅ Real-time booking and cancellation enforcement (1–14 day refund gating).
- ✅ Player ratings, endorsement-based unlock, cooldowns, and penalties.
- ✅ Gameweeks, global/club/DM chat rooms, and club governance.
- ✅ Managerial tools: revenue dashboard, booking oversight, turf-level analytics.
- ✅ Built-in anti-ghosting: rating-gated features, real-name policies, verification tiers.

### Tech Philosophy
- **Production-grade stack:** NestJS, GraphQL, TypeScript strict, Prisma (PostgreSQL 15), Recharts, JWT, SSLCommerz, Stripe, Cloudinary, Vercel, Render (or Heroku fallback). All code **TypeScript only**; no embedded Python/Lua/LLM-generated English.
- **Zero-trust foundation:** AI used for verification, analysis, and suggestions — **not** for runtime gatekeeping, auth, or payment logic.
- **UX consistency:** One UI codebase (shadcn components, OKLCH theme) deployed across all surfaces; client-side routing driven by a single navigation tree (no embedded `currentView` flags in `page.tsx`).
- **Code quality:** Standardized naming (`pascalCase` for components, `snake_case` for database, `camelCase` for code), proper type usage, and documented edge cases (idempotency, race conditions, race-free booking/payment logic).

---

## 2. Players: Authentication & Profiles

### 2.1 Authentication (BetterAuth, public endpoints only)
All login endpoints are **public** for self-service; sessions handled via `BetterAuth` server-side cookies.

- **Signup:** Public; creates a **UNVERIFIED** player. Requires only display name, email, password, and optional phone number. AI-based name normalization runs on display name, not the official name stored in the database.
- **Login:** Public — supports email/password + social OAuth (Google/GitHub) via BetterAuth. Returns session cookie on success.
- **Logout:** Public (clears session cookie).

#### Public auth-related endpoints (client-facing only)

| Endpoint | Method | Description |
|---|---|---|
| `/login` | GET | Show login form (email/password + OAuth buttons) |
| `/signup` | GET | Show signup form (name, email, password, optional phone) |
| `/api/auth/callback/:provider` | GET | OAuth provider callback (handled by BetterAuth) |

### 2.2 Player Profile (UNVERIFIED → VERIFIED → ELITE/PRO)

| Field | Type | Description |
|---|---|---|
| **id** | UUID (PK) | Player ID (primary key) |
| **displayName** | string (non-empty) | User-chosen display name — sanitized and lowercased on write for search indexing |
| **officialName** | string | Full name (optional; required for booking with ID verification) |
| **phone** | string | Optional phone number |
| **email** | string | Unique (index) |
| **profileImage** | string (URL) | Cloudinary hosted image (see §14) |
| **avatar** | enum {UNVERIFIED, VERIFIED, ELITE, PRO} | Status badge |
| **isBanned** | boolean | Admin-enforced ban flag (prevents login + public/private visibility) |
| **isFeatured** | boolean | Optional highlight for verified users |
| **isVerifiedByAdmin** | boolean | True once admin-approved |
| **verifiedAt** | timestamp | Date of admin verification |
| **aiVerificationStatus** | enum {PENDING, PASSED, FAILED} | AI-run national ID quality check |
| **aiVerificationBadge** | string | AI analysis badge text |
| **aiVerificationReport** | JSONB | Raw AI scoring artifacts |
| **totalRating** | number | Average rating from endorsements (0–5) |
| **endorsementCount** | number | Number of endorsements received |
| **bookingCount** | number | Number of successfully completed bookings |
| **isPremiumUser** | boolean | True for ELITE/PRO (lower fees, extended access) |
| **isBlocked** | boolean array | List of player IDs this user has blocked |
| **walletBalance** | integer (BDT) | Real balance used for instant refunds |
| **refundFenceEnd** | timestamp | End date/time when the current booking’s refund fence expires |
| **cooldownUntil** | timestamp | Cooldown enforced after disputes or booking cancellations |
| **subscriptionTier** | enum {FREE, GOLD, PLATINUM, DIAMOND} | Subscription level (see §5) |
| **subscriptionExpiresAt** | timestamp | Subscription end time |
| **stripeCustomerId** | string | Stripe customer identifier (for subscriptions) |
| **sslcommerzId** | string | SSLCommerz customer identifier |
| **createdAt** | timestamp | Record creation time |
| **updatedAt** | timestamp | Last update time |

### 2.3 Uniqueness and Constraints
- `email` unique (index).
- `phone` unique (index, optional).
- `displayName` unique (index).
- **One club per player:** A player may belong to at most one club. Enforced by unique constraint on `(playerId, clubId)` and by the business logic in `/api/clubs`.

---

## 3. Verification Workflow

**AI-based, two-stage verification process** that automatically grades ID quality before admin approval.

### 3.1 Initial Registration
- User provides **email, password, display name, optional phone**. Status = `UNVERIFIED`.
- Optional AI-based display-name clustering: AI suggests canonical names to reduce dups (e.g., “Saif Rony” → “Saif” or “Rony”).

### 3.2 Tier Progression (UNVERIFIED → VERIFIED → ELITE/PRO)

| Tier | Requirements |
|---|---|---|---|
| **UNVERIFIED** | New accounts (no verification completed) |
| **VERIFIED** | **Admin approval + Validated National ID** (e.g., NID, Passport, Driving License) |
| **ELITE** | ≥ 20 verified bookings OR 5 bookings with AI rating ≥ 4.5 |
| **PRO** | ≥ 50 verified bookings AND average endorsement rating ≥ 4.8 |

### 3.3 AI ID Verification (two-stage)

#### Stage 1 — Quality Check (runs on submit, no admin needed)
- **Input:** Raw photo + optional text capture.
- **AI steps:**
  1. **Face comparison:** Person in photo vs face on ID; if mismatch → auto-reject.
  2. **Text extraction (OCR):** Extract all text fields.
  3. **Cross-field validation:** Verify ID number format, dates, name consistency.
  4. **Quality scoring:** Image clarity, blur, lighting, metadata consistency.
- **Output:** `aiVerificationStatus` (`PENDING/PASSED/FAILED`), `aiVerificationBadge` (short human-readable status), `aiVerificationReport` (detailed JSON artifacts).
- **Logic:**
  - `PASSED` → status becomes `PENDING` for admin review.
  - `FAILED` → status becomes `FAILED` with auto-rejection reason.
  - `PENDING` → status


---

Not as simple as 5star rating system. This endorsement system is a bit more complex.
- Endorsement is not mandatory. 
- On the first field We shall ask the reviewer to provide the Overall Rating. This field will have a slider and an input box to write down the rating (in numeric format). Slider and input box are related. Tuning the slider shows the number in the input box. And changing input number takes effect in the slider. 
- Lowest 2 digits, highest 3 digits. Allowed range is 40 - 100 for Overall Rating. Any number outside the range automatically be adjusted to lowest or the highest number between 40 and 100.
- Below the Overall Rating field, there will be a set of more details field. There will be Attack, Pass, Stamina, Speed, Technique, Defense parameters. Similar to Overall ratings, there will be an input field followed by a slider (or vice versa, whichever looks good). As the overall rating is set, these sliders and input field will auto adjust to reflect the overall rating.
- The reviewer can then tune the parameters to adjust the true rating or input in the box as in the Overall rating. Example: Attack 97, Pass 92, Stamina 90, Speed 82, Technique 100, Defense 60. For an ST Player, the rating multiplication is Attack * .45, Pass * .08, Stamina * .10, Speed * .15, Technique * .2, Defense * .02. So rating for the Striker will 93.15 rounded to 93. So if the subjected player is an ST, the Overall rating will set at 93.
- After that there will be a set of checkboxes where the reviewer will tick the Strength and Weaknesses.
- Strength / Weakness: FInishing, Passing, Playmaking, Long balls, Long shots, Physique, Technique, Speed, High Pressing, Press Resistance, Interception, Ground duel, Aerial duels, Free Kick, Throw-ins, Penalty, One-on-One (GK), Long Shot Saving, Run outs (GK - Sweeper Keeping), Throwing, etc.

More to the Rating System:
- The reviewer can also write a comment about the player. This comment will be visible to the player and the public. The comment will be moderated by the admin before it is published.
- The reviewer can also choose to make the endorsement anonymous or public. If the endorsement is anonymous, the player will not be able to see the name of the reviewer. If the endorsement is public, the player will be able to see the name of the reviewer.
- The subjected Players profile will auto sort the Position (Labeled beside his name) by cumulative rating. But there is flexibility for the player to able to lock a position as the most preferred position and unmovable. 
- Admin should be able to 
  - fine tune the rating system and the endorsement system. 
  - set the weightage of each parameter and the overall rating. 
  - set the minimum and maximum rating for each parameter. 
  - set the minimum and maximum overall rating. 
  - set the minimum and maximum number of endorsements required for a player to be considered for a position or strength/weekness.

All Previous 2 years Approved Endorsed Ratings = Ap
Number of Endorsement in the last 2 years = Np

ST = ATT×.45+PAS×.05+STA×.12+SPE×.16+TEC×.2+DEF×0.02
CF = ATT×.35+PAS×.1+STA×.1+SPE×.16+TEC×.25+DEF×0.04
LW/ RW = ATT×.25+PAS×.1+STA×.1+SPE×.3+TEC×.3+DEF×.05
CAM = ATT×.25+PAS×.35+STA×.07+SPE×.05+TEC×.25+DEF×.03
CM = ATT×.1+PAS×.35+STA×.15+SPE×.05+TEC×.15+DEF×.1
CDM = ATT×.1+PAS×.25+STA×.25+SPE×.05+TEC×.1+DEF×.25
CB = ATT×.02+PAS×.15+STA×.25+SPE×.02+TEC×.01+DEF×.55
RB/LB = ATT×.05+PAS×.2+STA×.15+SPE×.2+TEC×.05+DEF×.35
GK = (Need proper formula for GK, but it will be based on the parameters relevant to goalkeeping)