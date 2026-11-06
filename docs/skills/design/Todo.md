# Design System & Content — To-do

**Covers:** tokens, theming, layout rules, chart theming, visual specs for key components, and real copy and data for every page
**PRD:** §5.2–§5.6, §7, §8, §9.1–§9.2, layouts in Epics 2 and 7–10
**Scope:** Phase 0 + Phase 1. The tactical formation planner (§9.3) and live slot board (§9.4) are Phase 2–3.
**Works with:** Frontend builds what's specified here. Database needs the seed content.

[← Back to index](../../Todo.md)

---

## Phase 0 — Foundation

### Design-system setup (§7)

- [x] shadcn on the `radix-nova` style with `baseColor: mist` (already in `components.json`)
- [ ] Diff every light and dark token in `globals.css` against §7. A spot check of `--primary`, `--chart-1` and `--radius` matches
- [ ] After the move to `apps/web`, confirm the `components.json` paths still resolve
- [ ] Remove hardcoded colors (hex, `slate-*`, `emerald-*`) from components and use tokens instead. Found in: landing, explore, venue detail, auth, profile, player dashboard, matchmaking, manager dashboard, admin dashboard, about
- [ ] Dark mode via `next-themes`, with a navbar toggle. Check every surface in both themes
- [ ] Apply the token intent map:
  - [ ] `--primary`: CTAs, confirmed states, the live discount price
  - [ ] `--muted-foreground`: the struck-through original price
  - [ ] `--destructive`: cancellations, penalties, block/freeze/ban, off days
  - [ ] `--sidebar-*`: dashboard shells

### Layout rules (§7)

- [ ] Explore cards all the same size; corner radius from `--radius`; smooth hover transform
- [ ] Grid: `lg:grid-cols-4`, 2 columns on tablet, 1 on mobile
- [ ] One dashboard shell (sidebar) shared by player, manager and admin

---

## Phase 1 — Core

### Charts (§8)

- [ ] One Recharts theme reading `--chart-1 … --chart-5`, working in light and dark
- [ ] Radar: profile header, six attributes
- [ ] Bar: venue peak hours
- [ ] Area/Line: manager 12-month revenue, peak vs promotional floor
- [ ] Area: player monthly spend
- [ ] Bar: venue rating distribution
- The Pie/Radar team-analytics chart (formations) depends on the Phase 2 tactical planner, so it's left out

### Component specs

- [ ] Promo price: base price struck through in `text-muted-foreground` beside the discount in `text-primary` (Epic 3)
- [ ] Off days in red (`--destructive`) on the manager calendar and the player availability grid (Epic 3)
- [ ] Skeleton cards with exactly the real Explore card's dimensions, so nothing shifts on load (§5.2)
- [ ] Empty-state pattern (icon, one line of real copy, CTA) for filtered Explore, My Bookings, Manage Inventories, Offers & Requests, Gameweeks Ledger, admin queues, and My Club ("You're not in a club yet") (§5.5, §5.6)
- [ ] 404 and 500 pages on the token theme (§5.5)
- [ ] Player profile header (§9.1): radar, positions by rating with a lock icon, strengths/weaknesses chips, Played for fun count, approved comments
- [ ] Match ledger card (Epic 9): "C" label, accepted vs Played for fun groups (muted, low opacity), "Result pending" badge
- [ ] Club profile header and roster table; `[TAG]` shown beside the club name everywhere (Epic 7)
- [ ] Chat drawer (Epic 8): right-side `Sheet`, 360 px on desktop, full width on mobile; tab badges; tombstone style; `[TAG]` in the primary color before the sender's name
- [ ] Match hub and `[Match 🔔]` badge (§9.2): own name highlighted in primary, animated kickoff countdown
- [ ] Difficulty tier badges, incl. Superstar ranks shown as "Superstar Gold II" (Epic 2)
- [ ] Status chips: Idle ⚪, Organizing 🔵, Interested 🟢 (Epic 2)
- [ ] Endorsement form (Epic 10): linked slider + number box; a picked trait fades out of the list and becomes a removable tag

### Landing (§5.3)

- [ ] Hero at 60–70vh max with a strong headline, booking CTA and an interactive 6v6 tactical miniature (Framer Motion)
- [ ] Designs for the other six sections: live metrics, featured turfs, how it works (Search → Select Formation → Reserve Slot), tactical module preview, verified testimonials, newsletter + FAQ accordion

### Content: zero placeholders (§5.2–§5.4, §7)

- [ ] Seed content for Database: real Dhaka addresses, realistic prices, genuine venue descriptions and amenities
- [ ] About page: mission, how the marketplace works, the story behind Turfifa
- [ ] Contact details (support email, phone, city, social links) in one shared source used by `/contact` and the footer
- [ ] Privacy Policy and Terms text
- [ ] FAQ entries on platform rules: refunds, cooldowns, deposits, booking approval, verification
- [ ] Testimonials from real local league captains (these still need collecting)
- [ ] Copy for every empty state above
- [ ] Footer site map with zero `#` links
