# DevOps & Infrastructure — To-do

**Covers:** monorepo, environments, third-party accounts, CI, hosting, deploys, launch
**PRD:** §1.2, §1.4, §1.8, §14.12, §15, §20
**Scope:** Phase 0 + Phase 1 only. Grafana Cloud, the worker and realtime services, staging, and the nightly sandbox suite are Phase 2–3.
**Needs first:** nothing. This is where Phase 0 starts.

[← Back to index](../../Todo.md)

---

## Phase 0 — Foundation

### Monorepo (§1.2)

- [ ] Turborepo + pnpm workspaces at the repo root (`turbo.json`, `pnpm-workspace.yaml`)
- [ ] Create the layout: `apps/web`, `apps/api`, `packages/db`, `packages/contracts`, `packages/config`
- [ ] Move the existing Next.js app (`src/`, `public/`, `components.json`, `next.config.ts`, `postcss.config.mjs`, `tsconfig.json`, `eslint.config.mjs`, `next-env.d.ts`) into `apps/web` with `git mv` so its history follows
- [ ] `packages/config`: shared ESLint, strict tsconfig, Prettier; point every app and package at it
- [ ] Root scripts through Turborepo: `dev`, `build`, `lint`, `typecheck`, `test`, `test:int` (§14.13)
- [ ] `.gitignore` covers `.next`, `dist`, `.turbo`, coverage output and `*.tsbuildinfo` in every workspace

### Environments & accounts

- [ ] `.env.example` for `apps/web`, `apps/api` and `packages/db`; real values never committed
- [ ] Supabase project on Postgres 16, used only as a Postgres host: no Supabase Auth, Storage or REST (§1.4)
  - [ ] `DATABASE_URL` → Supavisor pooler (app queries); `DIRECT_URL` → direct connection (migrations)
  - [ ] IPv6 check: if the API host has IPv4-only egress, point `DIRECT_URL` at the session-mode pooler. Copy connection strings from the Supabase dashboard (§20)
- [ ] Redis on Upstash or Railway (rate limiting in Phase 1; cache and queues later) (§1.4)
- [ ] Resend account and sending domain (verification, password reset, vote requests, contact form)
- [ ] Cloudinary account (signed uploads)
- [ ] SSLCommerz sandbox store; Stripe test account (`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`) (§15)

### CI on GitHub Actions (§14.12)

- [ ] Workflow on every PR and every push to `main`: typecheck, lint, unit + contract + component tests with the coverage gate, integration + concurrency tests (Ubuntu runners include Docker for Testcontainers)
- [ ] Job fails when `drizzle-kit generate` leaves an uncommitted migration
- [ ] Turborepo caching so an unchanged package isn't retested
- [ ] Upload every package's coverage report as an artifact (§14.11)
- [ ] Protect `main`: blocking jobs must pass before merge, and deploys run only from a green `main`

---

## Phase 1 — Core (to the launch line)

### Hosting (§1.8, §20)

- [ ] Vercel project for `apps/web` with root directory `apps/web`, deploying on merge to `main`; re-link the existing `.vercel` config
- [ ] Railway or Render service for `apps/api`
  - [ ] Set `trust proxy` to the host's real proxy-hop count (§1.4). A value that's too high lets clients spoof `X-Forwarded-For`
  - [ ] Health check on `/readyz`; host sends `SIGTERM` and waits for in-flight requests to drain (§1.4)
  - [ ] The GeoLite2-Country `.mmdb` in `apps/api/assets/` ships with the build (§15)
- [ ] Deploy runs `drizzle-kit migrate` over `DIRECT_URL`. Never `drizzle-kit push` (§20)
- [ ] `WEB_ORIGIN` set for CORS
- [ ] Refresh cookie across the Vercel and API domains: browsers block third-party cookies, so serve the API from a subdomain of the web domain (e.g. `api.<domain>`) or confirm the cookie still arrives (`SameSite`, `Secure`, `domain`, `path`)
- [ ] Register the deployed URLs with the gateways:
  - [ ] SSLCommerz success, fail, cancel and IPN URLs
  - [ ] Stripe webhook endpoint for `payment_intent.succeeded`, `payment_intent.payment_failed`, `charge.refunded`

### Launch checklist (§20)

- [ ] Live frontend URL
- [ ] Live API URL with `/healthz` returning 200
- [ ] Public Swagger UI at `/docs`
- [ ] GitHub monorepo link (frontend and backend both inside)
- [ ] Postman collection + environment committed
- [ ] Demo credentials (player, manager, admin) verified against the deployed API
- [ ] Seed data with zero placeholder content: real Dhaka addresses, realistic prices and descriptions
- [ ] README with setup, env template and an architecture diagram (replaces the create-next-app README and the old separate `turfifa-server` instructions)
- [ ] CI green on `main`: unit, contract, component, integration and concurrency suites, plus the domain-rule coverage gate
