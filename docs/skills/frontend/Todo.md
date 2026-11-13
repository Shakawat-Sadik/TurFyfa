# Frontend — To-do

**Covers:** `apps/web`: Next.js 16 App Router, React 19, Tailwind 4, shadcn/ui
**PRD:** §1.3, §4 (all `[REQUIRED]` epics), §5, §6 (checkout), §8, §9.1–§9.2
**Scope:** Phase 0 + Phase 1. The RTK tactical planner, WebSocket push, live slot board, webhook settings and Google OAuth are Phase 2–3.
**Needs first:** DevOps (move into `apps/web`), Backend (`packages/contracts`, endpoints), Design (tokens, specs, copy)

**Starting point:** the current app already has pages for landing, explore, venue detail, auth, profile, the three dashboards and matchmaking, plus error boundaries. It runs on hand-written local types (`src/lib/api-types.ts`) and needs wiring to the real API.

[← Back to index](../../Todo.md)

---

## Phase 0 — Foundation

### Routes (§5.1)

- [x] Align the route tree with §5.1:
  - Public: `/`, `/explore`, `/explore/[id]`, `/about`, `/contact`, `/login`, `/register`, `/privacy`, `/terms`, `/clubs`, `/clubs/[id]`
  - Player: `/dashboard`, `/dashboard/bookings`, `/dashboard/matrix`, `/dashboard/ledger`, `/profile`, `/match/[teamId]`, `/clubs/create`, `/clubs/[id]/manage`
  - Manager: `/manager`, `/manager/turfs/add`, `/manager/turfs/manage`, `/manager/turfs/[id]/schedule`, `/manager/turfs/[id]/slots`, `/manager/bookings`
  - Admin: `/admin`, `/admin/users`, `/admin/alerts`, `/admin/venues`
- [x] Replace the current `/player` and `/matchmaking` routes with the `/dashboard/*` routes *`/matchmaking` fed into the `/player` route instead.
- [ ] Merge the duplicate `components/shared/navbar-footer.tsx` and `components/shared/Navbar-x-Footer.tsx`

### Data layer (§1.3)

- [ ] TanStack React Query provider. All server data lives only in React Query
- [ ] Zustand limited to client-owned state: in-memory access token, theme, sidebar collapse, notification badge count
- [ ] API client (adapt the existing `src/lib/api-client.ts`): bearer token from memory, `credentials: 'include'` for the refresh cookie, one shared refresh on 401, unwrap the §11.2 envelope and map `errors[]` onto form fields
- [ ] Public pages (`/`, `/explore`, `/explore/[id]`) render as Server Components over REST
- [ ] Forms: React Hook Form + `zodResolver` with schemas imported from `packages/contracts`. Delete `src/lib/api-types.ts` once everything uses them
- [ ] Role-based route protection in the UI (UX only; the server does the real check)

---

## Phase 1 — Core

### Auth and onboarding (Epic 1)

- [ ] `/register`: role choice (Player / Turf Manager) branches the flow
  - [ ] Player branch: preferred payment vectors (bKash, Nagad, Upay, Others with a free-text field), 1–3 positions, six self-ratings within 40–95
- [ ] `/login`, plus Demo Player / Demo Manager / Demo Admin buttons in seeded/staging builds only
- [ ] Verify-email, forgot-password and reset-password pages
- [ ] Unverified accounts can browse but get a clear prompt when they try to book, host or apply

### Global shell (§5.1, §5.4, §5.5, §5.9, §9.2)

- [ ] Navbar: at least 3 links logged out and 5 logged in; chat icon; notification bell; `[Match 🔔]` badge when the player has a confirmed booking or team
- [ ] Footer on every route: site map (plus role dashboard links when logged in), contact block from the shared source, social links in new tabs, `/privacy` and `/terms`. Zero `#` links
- [ ] Notification feed with mark read and read all, polled through React Query; dashboard toasts
- [ ] `error.tsx` on `/explore`, `/explore/[id]` and every dashboard; custom `not-found.tsx` linking to `/` and `/explore`

### Public pages (§5.2–§5.3)

- [ ] Home with the 7 sections: hero, live metrics from the API, featured turfs, how it works, tactical preview, testimonials, newsletter + FAQ
- [ ] `/about`, `/privacy`, `/terms`
- [ ] `/contact` form and newsletter signup via Server Actions → `POST /api/contact`, `POST /api/newsletter`

### Explore (§5.2)

- [ ] Debounced search; at least two filters at once (surface, price range, rating, time type); sort (price ↑, rating ↓, newest); cursor pagination
- [ ] Filter state in the URL query string, so it's shareable, survives refresh and Server Components can read it
- [ ] 4 / 2 / 1-column grid; exact skeleton cards; designed empty state

### Venue detail `/explore/[id]` (§5.2)

- [ ] Cloudinary media carousel, overview, amenities, location, specifications
- [ ] Availability grid by day and time type: only the days shown, off days in red, promo strikethrough
- [ ] Peak-hours bar chart
- [ ] Review aggregator (Recharts distribution + review list) and "Rate the turf" for eligible players
- [ ] "Message Manager" opens a DM in the chat drawer

### Booking and checkout (§6)

- [ ] Claim a slot. On 409 ("just taken"), refetch the grid and say so
- [ ] Checkout modal with a 15-minute countdown matching `holdExpiresAt`
- [ ] Deposit vs full when the venue minimum is below 100 %: show the deposit, the balance due at the venue and the full price
- [ ] Detect the gateway, then show either the SSLCommerz "Pay with local methods" redirect or Stripe Elements inline (load Stripe.js only for Stripe)
- [ ] "Switch to international card / Switch to local payment" override toggle
- [ ] Success, fail and cancel return pages read the booking status from the API. The redirect itself proves nothing

### Player dashboard (§5.6)

- [ ] My Bookings: latest 20; status incl. "Awaiting venue approval"; payment status; "৳X due at the venue"; cancellation window and cancel action
- [ ] Offers & Requests Matrix:
  - [ ] Join filter (Requested / Offer), with invalidated requests greyed out and the reason shown
  - [ ] Scout filter (Offered / Interested); VCs also see the applicant queues of teams they're VC of
- [ ] Gameweeks Ledger: cards per Epic 9, accepted vs Played for fun, pin/unpin (max 5), submit/resubmit result, vote, endorse, rate the turf
- [ ] Spend analytics area chart
- [ ] My Club card, or its empty state linking to `/clubs` and `/clubs/create`

### Matchmaking and match hub (Epic 2, §9.2)

- [ ] Status switcher: Idle ⚪ / Organizing 🔵 / Interested 🟢
- [ ] Difficulty Ladder: browse recruiting teams by tier, send join requests, show cooldown messages
- [ ] Captain tools: recruiting toggle, direct offers, accept/decline queue, pick up to 2 VCs
- [ ] `/match/[teamId]`: venue address, slot time, roster with the player's own name highlighted, kickoff countdown, withdraw with a late-pull-out warning

### Profile and endorsements (Epics 1, 9, 10, §9.1)

- [ ] `/profile` header: image, name, height/weight, stars, matches, goals, assists, Played for fun, radar chart, positions by rating with lock icon, overall, strengths/weaknesses chips, approved comments
- [ ] Edit mutable fields. Self-ratings stay editable until the first endorsement, then show the "file an admin dispute" warning
- [ ] Lock / unlock a preferred position
- [ ] Endorsement form:
  - [ ] overall slider ↔ number box (40–100, snapping)
  - [ ] the overall fills all six attributes; editing one recalculates the overall with the displayed position's weights
  - [ ] strengths/weaknesses as removable tags; a trait can't be both
  - [ ] optional comment; anonymous toggle
- [ ] Match result form (scoreline, per-player goals, assists, star pick) and the voting UI

### Clubs (Epic 7)

- [ ] `/clubs`: search by name or tag; sort by average rating or member count
- [ ] `/clubs/[id]`: profile and roster; "Request to Join" on Open clubs
- [ ] `/clubs/create`, redirecting players who are already in a club
- [ ] `/clubs/[id]/manage`:
  - [ ] roster with kick and promote/demote
  - [ ] invite modal with player search; Requests tab
  - [ ] settings (privacy, description, tag once)
  - [ ] transfer ownership; disband
- [ ] Club invites in the notification feed with Accept / Decline

### Chat drawer (Epic 8)

- [ ] Right-side `Sheet` opened from the navbar icon, with Global / Club / Messages tabs and unread badges. The Club tab is hidden without a membership
- [ ] Poll the active tab every 5 s (`refetchInterval: 5000`)
- [ ] Turf Managers see an info banner instead of the Global input
- [ ] DM thread list (name, role badge, 60-char preview, time); thread view with upward infinite scroll, 20 per load; mark read
- [ ] "On behalf of club" toggle for Club Admins messaging managers
- [ ] Auto-scroll only when already at the bottom; relative times under 1 h, absolute after; 500-char limit; delete → tombstone for those allowed

### Turf Manager (Epic 3, §5.7)

- [ ] `/manager` dashboard:
  - [ ] 12-month revenue chart
  - [ ] incoming approval queue: details modal, Approve / Reject, time left before the automatic refund
  - [ ] confirmed bookings table: cancel up to 1 h before kickoff (shows the refund-gated status), mark balance received, report captain or team
  - [ ] CSV export for a date range
- [ ] `/manager/turfs/add`: venue form with Cloudinary signed uploads, deposit %, auto-approval toggle, then straight into the schedule wizard
- [ ] `/manager/turfs/manage`: venue list and edit
- [ ] Schedule wizard `/manager/turfs/[id]/schedule`:
  - [ ] Hours: per-weekday windows, several per day, past-midnight closing, "Same every day" toggle
  - [ ] Price bands: rename, retime, split, merge, add; weekend price; overlap and gap warnings
  - [ ] Preview: one-week grid with "N slots · M min unused"; click a cell to switch it off
  - [ ] Days generated / days shown settings
- [ ] Slot calendar `/manager/turfs/[id]/slots`:
  - [ ] week view; click a cell to block it or set a special price
  - [ ] drag-select for bulk price, promo or block
  - [ ] add a one-off slot; date closures with the list of affected bookings
  - [ ] held and booked cells locked
  - [ ] optimistic updates that roll back with an explanation on 409
- [ ] `/manager/bookings`: the full bookings list for the manager's venues

### Admin (§5.8)

- [ ] `/admin`: platform metrics (GMV, booking volume, active users, cancellation rate)
- [ ] `/admin/users`: freeze, limit, ban
- [ ] `/admin/alerts`: Dispute Center (late pull-outs, attribute disputes, failed refunds, token reuse, user reports, late-payment refunds)
- [ ] `/admin/venues`: venue moderation and date closures
- [ ] Rating settings: position weights with a live check that each row sums to 1.00, ranges, thresholds, averaging window, trait list
- [ ] Endorsement comment moderation, and removing an endorsement
