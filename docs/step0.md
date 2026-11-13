# Step 0 — Convert to a Monorepo & Prepare Frontend Hosting (Cloudflare Workers)

A step-by-step guide to move Turfifa from "one Next.js folder" to the monorepo described in the PRD (§1.2), and to deploy the frontend to **Cloudflare Workers on the free plan**, with no card and no cost.

**Time needed:** about 2–3 hours the first time.
**You will end with:**

- `apps/web` (the Next.js app) inside a Turborepo + pnpm workspace,
- an empty `packages/contracts` package that already works, ready for shared Zod schemas,
- the site live at `https://turfifa-web.<your-subdomain>.workers.dev`,
- automatic redeploys every time you push to `main`.

---

## How to use this guide

- Run every command from the **repo root** (`turfifa.com/`) unless a step says otherwise.
- After each part there is a **✅ Check**. Don't move on until it passes; a problem is much easier to fix right where it appears.
- Lines starting with `#` inside code blocks are comments. You don't type them.
- Commit after each part. If something breaks, you can go back with `git restore` / `git reset`.

### Where you are starting from

```text
turfifa.com/
├── docs/
├── frontend/          ← the Next.js app (package name "turfifa.com")
├── public/            ← 5 unused starter SVGs from create-next-app
├── package.json       ← root, scripts use "pnpm --filter turfifa.com"
├── pnpm-workspace.yaml
└── pnpm-lock.yaml
```

### Where you are going

```text
turfifa.com/
├── apps/
│   └── web/           ← the Next.js app (package name "@turfifa/web")
├── packages/
│   ├── config/        ← shared TypeScript settings
│   └── contracts/     ← shared Zod schemas (empty for now)
├── docs/
├── .gitignore         ← new, root level
├── .node-version      ← tells every tool "use Node 24"
├── package.json
├── pnpm-workspace.yaml
├── pnpm-lock.yaml
└── turbo.json         ← new
```

`apps/api`, `apps/worker` and `apps/realtime` come later, in their own steps.

---

## Part 0 — Prerequisites and safety net

### 0.1 Check your tools

```bash
node -v      # should print v24.x
pnpm -v      # should print 10.x
git --version
```

If `pnpm` is missing: `corepack enable` and then `corepack prepare pnpm@10.12.4 --activate`.

### 0.2 Save your current work first

You currently have many uncommitted changes (`git status` shows dozens of modified and new files). **Commit them before restructuring**, so the move to `apps/web` is a clean, separate commit.

```bash
git add -A
git commit -m "WIP: frontend changes before monorepo restructure"
```

### 0.3 Work on a branch

```bash
git switch -c chore/monorepo
```

If anything goes badly wrong, `git switch main` takes you back to safety.

> **A note about your drive.** The project lives on `/run/media/saadiq/New Volume/…`. That path has a space in it, and external or NTFS drives sometimes handle symlinks (which pnpm uses) and file permissions badly. Your install already works, so it's probably fine. If you see strange `EPERM`, `EACCES` or "symlink" errors later, the quickest fix is to clone the repo into your home folder (e.g. `~/projects/turfifa.com`) and continue there.

---

## Part 1 — Clean up before moving

### 1.1 Delete the unused root `public/` folder

The root `public/` holds the five `create-next-app` starter SVGs (`file.svg`, `globe.svg`, `next.svg`, `vercel.svg`, `window.svg`). Nothing in `frontend/src` uses them, and Next.js would never serve them from the repo root anyway: it only serves the `public/` folder **inside the app's own folder**.

```bash
git rm -r public
```

Your favicon lives in `frontend/src/app/favicon.ico`, so it's unaffected.

### 1.2 Stop tracking `frontend/dev/`

`frontend/dev/` contains dev-server logs and generated types. It was committed by accident and changes every time you run `pnpm dev`. Next.js recreates it on its own.

```bash
git rm -r --cached frontend/dev
```

(`--cached` removes it from Git only; the files stay on disk.)

### 1.3 Delete the Vercel link folder

`frontend/.vercel/` connects the folder to an old Vercel project. You're moving to Cloudflare, so delete it:

```bash
rm -rf frontend/.vercel
```

### 1.4 Delete installed packages and build output

`node_modules` folders contain **symlinks with relative paths**. Moving `frontend/` one level deeper (to `apps/web/`) breaks every one of them. Delete them now and reinstall later; it's faster than debugging.

```bash
rm -rf node_modules frontend/node_modules frontend/.next frontend/tsconfig.tsbuildinfo
```

✅ **Check:** `git status` shows `public/*` and `frontend/dev/*` as deleted, and nothing else unexpected.

```bash
git commit -m "chore: remove unused starter assets and tracked dev output"
```

---

## Part 2 — Move the app to `apps/web`

### 2.1 Move it with `git mv`

`git mv` moves the folder **and** tells Git it was a rename, so `git log --follow` and `git blame` keep the full history of every file.

```bash
mkdir -p apps packages
git mv frontend apps/web
```

`git mv` renames the whole folder on disk, so your untracked `.env.local` and `.private/` move with it. Confirm:

```bash
ls -a apps/web
# should include: .env.local  .gitignore  src  package.json  next.config.ts ...
```

### 2.2 Rename the package

Open `apps/web/package.json` and change the name. Monorepo packages conventionally share a scope (`@turfifa/…`), which makes them easy to tell apart from npm packages:

```diff
- "name": "turfifa.com",
+ "name": "@turfifa/web",
```

### 2.3 Fix the workspace file

Replace the whole of `pnpm-workspace.yaml` with:

```yaml
packages:
  - apps/*
  - packages/*

# pnpm 10 blocks install scripts by default. These packages need theirs:
#  - sharp, unrs-resolver: used by Next.js / ESLint
#  - esbuild, workerd: used by Wrangler (Cloudflare's CLI, added in Part 7)
onlyBuiltDependencies:
  - esbuild
  - sharp
  - unrs-resolver
  - workerd
```

What changed and why:

- `frontend` is removed from the list, because `apps/*` now covers the app.
- The old file listed `sharp` and `unrs-resolver` under **both** `allowBuilds` and `ignoredBuiltDependencies`, which contradict each other. `onlyBuiltDependencies` is the single pnpm 10 setting for this.

If a later `pnpm install` prints *"Ignored build scripts: …"*, run `pnpm approve-builds`, pick the listed packages, and they're added for you.

### 2.4 Add a root `.gitignore`

There is no `.gitignore` at the root yet, so the root `node_modules/` is not ignored. Create `.gitignore` at the repo root:

```gitignore
# dependencies
node_modules/

# build output and caches
.turbo/
.next/
.open-next/
.wrangler/
dist/
coverage/
*.tsbuildinfo

# env files: never commit secrets
.env
.env.*
!.env.example
.dev.vars
.dev.vars.*

# editors / OS
.DS_Store
.vscode/*
!.vscode/extensions.json

# personal / tools
.private/
.claude/
```

Then add these lines to the **end** of `apps/web/.gitignore` (it keeps its own Next.js rules):

```gitignore
# Next.js dev logs (Part 1.2)
/dev/

# Cloudflare / OpenNext (Part 7)
.open-next
.wrangler
.dev.vars
```

### 2.5 Pin the Node version

Create a file named `.node-version` at the repo root containing just:

```text
24
```

Cloudflare's build system, and version managers like `fnm` and `nvm`, read this file. Without it, Cloudflare may build with a different Node version than you use locally.

✅ **Check:** nothing to run yet; installing happens in Part 3.

---

## Part 3 — Add Turborepo

**What it does:** Turborepo runs a script (`build`, `lint`, `dev`…) in every package that has it, in the right order, and **caches** the results. If `packages/contracts` hasn't changed, it doesn't rebuild it. With one app it's a small win; with `web` + `api` + `worker` it's a big one.

### 3.1 Install it at the root

```bash
pnpm add -D -w turbo
```

`-w` means "install into the workspace root", not into an app.

### 3.2 Create `turbo.json` at the root

```json
{
  "$schema": "https://turborepo.com/schema.json",
  "ui": "tui",
  "tasks": {
    "build": {
      "dependsOn": ["^build"],
      "inputs": ["$TURBO_DEFAULT$", ".env*"],
      "outputs": [".next/**", "!.next/cache/**", "dist/**"],
      "env": ["API_ORIGIN"]
    },
    "cf:build": {
      "dependsOn": ["^build"],
      "inputs": ["$TURBO_DEFAULT$", ".env*"],
      "outputs": [".open-next/**"],
      "env": ["API_ORIGIN"]
    },
    "lint": {
      "dependsOn": ["^lint"]
    },
    "check-types": {
      "dependsOn": ["^check-types"]
    },
    "dev": {
      "cache": false,
      "persistent": true
    }
  }
}
```

How to read it:

- `"dependsOn": ["^build"]`: before building a package, build the packages **it depends on** (the `^` means "my dependencies"). When `web` imports `@turfifa/contracts`, contracts builds first.
- `"outputs"`: the folders Turbo saves in its cache. `.next/cache` is excluded because it's large and Next manages it itself.
- `"env": ["API_ORIGIN"]`: Turbo 2 runs tasks in **strict env mode** and hides environment variables you haven't declared. `NEXT_PUBLIC_*` variables are allowed automatically for Next.js apps, but `API_ORIGIN` (used in Part 6) must be listed here or the build won't see it.
- `"dev"`: never cached, and `persistent` because it keeps running.

### 3.3 Update the root `package.json`

Replace the whole file with:

```json
{
  "name": "turfifa-monorepo",
  "private": true,
  "packageManager": "pnpm@10.12.4",
  "engines": {
    "node": ">=24"
  },
  "scripts": {
    "dev": "turbo run dev",
    "build": "turbo run build",
    "lint": "turbo run lint",
    "check-types": "turbo run check-types",
    "web:dev": "turbo run dev --filter=@turfifa/web",
    "web:preview": "pnpm --filter @turfifa/web cf:preview",
    "web:deploy": "pnpm --filter @turfifa/web cf:deploy"
  },
  "devDependencies": {
    "turbo": "<keep the version pnpm wrote in 3.1>"
  }
}
```

> Don't type `<keep the version…>` literally. Leave whatever version `pnpm add` wrote in step 3.1.

### 3.4 Add a `check-types` script to the app

In `apps/web/package.json`, add to `"scripts"`:

```json
"check-types": "tsc --noEmit"
```

### 3.5 Install and run

```bash
pnpm install
pnpm web:dev
```

✅ **Check:**

1. `pnpm install` finishes without errors and creates **one** `pnpm-lock.yaml` at the root (there should be none in `apps/web`).
2. `pnpm web:dev` starts Next.js. Open <http://localhost:3000>; the landing page loads, along with `/explore` and `/auth/login`.
3. Stop it (`Ctrl+C`) and run:

```bash
pnpm build          # production build through Turbo
pnpm build          # run it again — should finish almost instantly with "FULL TURBO"
pnpm lint
pnpm check-types
```

The second `pnpm build` printing **`>>> FULL TURBO`** proves caching works.

```bash
git add -A
git commit -m "chore: move frontend to apps/web and add Turborepo"
```

---

## Part 4 — Shared packages

These are tiny now, but creating them proves the workspace wiring works before the backend arrives.

### 4.1 `packages/config`: shared TypeScript settings

Create `packages/config/package.json`:

```json
{
  "name": "@turfifa/config",
  "version": "0.0.0",
  "private": true,
  "files": ["tsconfig.base.json"]
}
```

Create `packages/config/tsconfig.base.json`:

```json
{
  "$schema": "https://json.schemastore.org/tsconfig",
  "compilerOptions": {
    "strict": true,
    "skipLibCheck": true,
    "esModuleInterop": true,
    "resolveJsonModule": true,
    "isolatedModules": true,
    "forceConsistentCasingInFileNames": true,
    "noUncheckedIndexedAccess": true
  }
}
```

`apps/api` will extend this later, so both apps share the same strictness. Leave `apps/web/tsconfig.json` as it is for now, because Next.js manages parts of that file itself.

### 4.2 `packages/contracts`: shared Zod schemas

This is where the PRD's "one schema, three enforcement points" (§10.2) lives.

Create `packages/contracts/package.json`:

```json
{
  "name": "@turfifa/contracts",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "exports": {
    ".": "./src/index.ts"
  },
  "scripts": {
    "check-types": "tsc --noEmit"
  },
  "dependencies": {
    "zod": "^3.25.76"
  },
  "devDependencies": {
    "@turfifa/config": "workspace:*",
    "typescript": "^5"
  }
}
```

Important details:

- `"exports": "./src/index.ts"` points **directly at TypeScript source**. There is no build step: Next.js compiles it (configured in 4.3), and later NestJS will too. This is called a "just-in-time" internal package and is the simplest setup for a monorepo.
- `zod` uses **the same version range as `apps/web`**. Two different Zod versions in one repo would give you two incompatible copies of `z`.
- `workspace:*` means "use the copy in this repo", never one from npm.

Create `packages/contracts/tsconfig.json`:

```json
{
  "extends": "@turfifa/config/tsconfig.base.json",
  "compilerOptions": {
    "module": "esnext",
    "moduleResolution": "bundler",
    "target": "es2022",
    "noEmit": true
  },
  "include": ["src"]
}
```

Create `packages/contracts/src/index.ts` with one real schema from the PRD (§5.2, contact form) so there is something to import:

```ts
import { z } from "zod";

export const contactInput = z.object({
  name: z.string().trim().min(2, "Please enter your name").max(80),
  email: z.string().trim().email("Please enter a valid email"),
  message: z.string().trim().min(10, "Tell us a bit more").max(2000),
});

export type ContactInput = z.infer<typeof contactInput>;
```

### 4.3 Let the web app use it

```bash
pnpm --filter @turfifa/web add @turfifa/contracts@workspace:*
```

Then tell Next.js to compile that package's TypeScript. In `apps/web/next.config.ts`:

```ts
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactCompiler: true,
  transpilePackages: ["@turfifa/contracts"],
};

export default nextConfig;
```

(Part 6 and Part 7 add more to this file.)

✅ **Check:** temporarily add this to the top of any page (for example `apps/web/src/app/contact/page.tsx`):

```ts
import { contactInput } from "@turfifa/contracts";
console.log(contactInput.safeParse({ name: "Sadik", email: "x", message: "hi" }).success);
```

Run `pnpm web:dev` and open `/contact`. The terminal prints `false` (the email is invalid). The import works, so **remove those two lines**, then:

```bash
pnpm install
pnpm check-types
git add -A
git commit -m "chore: add shared config and contracts packages"
```

---

## Part 5 — Prepare the app for Cloudflare's free plan

The Workers free plan has two limits that matter to a Next.js app:

| Limit | Free plan | What happens if exceeded |
|---|---|---|
| Size of the deployed Worker | **3 MiB compressed (gzip)** | `wrangler deploy` refuses to upload |
| CPU time per request | **~10 ms** (waiting on network calls doesn't count) | that request fails with **error 1102** |

These steps keep you inside both.

### 5.1 Remove dependencies you don't use

```bash
pnpm --filter @turfifa/web remove better-auth
```

- **`better-auth`**: nothing imports it, and the PRD uses hand-rolled JWT auth (Epic 1). It's dead weight.

### 5.2 Use one animation library, not two

You have both `framer-motion` and `motion`. `motion` is the newer name of the same library: 43 files already import `motion/react`, and only 2 still import `framer-motion`:

- `apps/web/src/components/landing/landing-page.tsx`
- `apps/web/src/components/ui/smooth-scroll.tsx`

In both files change the import line:

```diff
- import { motion, AnimatePresence } from "framer-motion";
+ import { motion, AnimatePresence } from "motion/react";
```

(Keep whatever names each file imports; only the `from "…"` part changes.) Then:

```bash
pnpm --filter @turfifa/web remove framer-motion
```

Shipping both would put roughly the same library into your bundle twice.

### 5.3 Load heavy, rarely used components lazily

`shiki` (syntax highlighting, used by `ui/code-block.tsx`) and the WebGL shaders (`@paper-design/shaders-react`) are large. If a page uses them, load them with `next/dynamic` so they become separate files loaded **only** when needed, instead of being part of every page:

```tsx
import dynamic from "next/dynamic";

const CodeBlock = dynamic(
  () => import("@/components/ui/code-block").then((m) => m.CodeBlock),
  { ssr: false },
);
```

`ssr: false` means it renders only in the browser, which also saves server CPU (the 10 ms limit).

> `next/dynamic` with `ssr: false` must be used inside a Client Component (a file with `"use client"`).

If no page uses `code-block` yet, leave it alone. Code that is never imported is not bundled.

### 5.4 Keep server rendering light (for the 10 ms limit)

The rule of thumb for this project:

| Pages | How they render | Why |
|---|---|---|
| `/`, `/about`, `/contact`, legal pages | **Static**: built once at build time | Zero CPU per request |
| `/explore`, `/explore/[id]` | Server-rendered, cached with `export const revalidate = 60` | Good for Google; re-rendered at most once a minute |
| Dashboards (`/player`, `/manager`, `/admin`, …) | Render a light shell on the server; fetch data in the browser with React Query | Personal data can't be cached anyway, and this is what the PRD prescribes (§1.3) |

After `pnpm build`, Next.js prints a route table. `○` means **static**, `ƒ` means **rendered on every request**. Aim for `○` on every public marketing page.

### 5.5 Images

You don't use `next/image` yet. When you do, Next's built-in image optimizer is **not** available on Cloudflare's free plan (it needs Cloudflare Images, a paid product). Use Cloudinary, which the PRD already chose (§1.4), as the loader. Add this to `next.config.ts` **when you start using `<Image>`**:

```ts
images: {
  loader: "custom",
  loaderFile: "./src/lib/cloudinary-loader.ts",
},
```

and create `apps/web/src/lib/cloudinary-loader.ts`:

```ts
// Next.js calls this for every <Image>. Cloudinary resizes and converts formats for free.
export default function cloudinaryLoader({
  src,
  width,
  quality,
}: {
  src: string;
  width: number;
  quality?: number;
}) {
  const params = ["f_auto", "c_limit", `w_${width}`, `q_${quality ?? "auto"}`].join(",");
  // src is the image's public ID, e.g. "venues/dhanmondi-arena/cover"
  return `https://res.cloudinary.com/<your-cloud-name>/image/upload/${params}/${src}`;
}
```

✅ **Check:**

```bash
pnpm build
```

Builds cleanly; the route table shows `○` for `/`, `/about` and `/contact`.

```bash
git add -A
git commit -m "chore: trim dependencies for Cloudflare free plan"
```

---

## Part 6 — Environment variables, and the API path for later

### 6.1 Understand the two kinds of variables

This is the most common beginner trap with Next.js hosting:

| Kind | Example | When its value is read | Where to set it on Cloudflare |
|---|---|---|---|
| `NEXT_PUBLIC_*` | `NEXT_PUBLIC_SITE_URL` | **At build time.** The value is pasted into the JavaScript sent to browsers. | **Build** variables (or a `.env.production` file) |
| Everything else | `API_ORIGIN` | At build time for `next.config.ts`; at run time for server code | Build variables **and/or** Worker variables |

Two consequences:

- Changing a `NEXT_PUBLIC_*` value requires a **rebuild**. Editing it in the dashboard alone does nothing.
- A `NEXT_PUBLIC_*` value is **public**: anyone can read it in the browser. Never put a secret there.

### 6.2 Clean up `apps/web/.env.local`

Your current file still describes the old plan (*"Express + Prisma"*) and has Supabase keys. Per the PRD (§1.4), Supabase is only the Postgres host, and only the backend talks to it, so **the frontend needs no Supabase keys**. Replace the file with:

```bash
# apps/web/.env.local — local development only, never committed

# Where the NestJS API runs locally (apps/api, later)
API_ORIGIN=http://localhost:3000

# Public URL of this site (used for canonical links, emails, etc.)
NEXT_PUBLIC_SITE_URL=http://localhost:3001
```

> When `apps/api` exists, it and Next.js can't both use port 3000. Run Next on 3001: change the web `dev` script to `next dev --port 3001`.

Also create `apps/web/.env.example`. It's committed, so the next developer (or future you) knows which variables exist:

```bash
API_ORIGIN=http://localhost:3000
NEXT_PUBLIC_SITE_URL=http://localhost:3001
```

Your code currently reads `SERVER_URL`, `REMOTE_SERVER_URL` and `NEXT_PUBLIC_API_BASE_URL` (`src/lib/actions.ts`, `src/lib/api-client.ts`). Leave them for now; they all fall back to `localhost:5000`. You'll switch them to the setup below when you build `apps/api`.

### 6.3 The API proxy (prepared now, switched on later)

As discussed: if the browser calls `turfifa-api.onrender.com` directly from `turfifa-web.workers.dev`, the refresh-token cookie becomes a **third-party cookie**, which Safari blocks. Users would be logged out every 15 minutes. The fix is to let the browser call **your own site** at `/api/...` and have Next.js forward the request to Render.

Add this to `apps/web/next.config.ts`. It does nothing until `API_ORIGIN` is set, so it's safe to add now:

```ts
import type { NextConfig } from "next";

const apiOrigin = process.env.API_ORIGIN; // e.g. https://turfifa-api.onrender.com

const nextConfig: NextConfig = {
  reactCompiler: true,
  transpilePackages: ["@turfifa/contracts"],

  async rewrites() {
    if (!apiOrigin) return [];
    return [
      { source: "/api/:path*", destination: `${apiOrigin}/api/:path*` },
      { source: "/trpc/:path*", destination: `${apiOrigin}/trpc/:path*` },
    ];
  },
};

export default nextConfig;
```

Later, in browser code, the API base URL simply becomes `""` (same site), e.g. `fetch("/api/venues")`.

> **Don't create Next.js route handlers under `app/api/`.** That path now belongs to the proxy. If you ever need a Next-only endpoint, put it somewhere else (e.g. `app/internal/`).

✅ **Check:** `pnpm web:dev` still works, and so does `pnpm build`.

```bash
git add -A
git commit -m "chore: env cleanup and API proxy rewrites"
```

---

## Part 7 — Cloudflare setup with OpenNext

**What is OpenNext?** Cloudflare Workers don't run `next start`. `@opennextjs/cloudflare` is an adapter that takes your normal `next build` output and repackages it into a Worker. You keep writing ordinary Next.js.

### 7.1 Create a Cloudflare account (free, no card)

1. Go to <https://dash.cloudflare.com/sign-up> and sign up with email.
2. Verify your email.
3. In the dashboard, open **Workers & Pages** once. Cloudflare asks you to choose a **workers.dev subdomain** (e.g. `turfifa`). Your site will live at `https://turfifa-web.<subdomain>.workers.dev`.

The free plan never asks for a card.

### 7.2 Install the adapter and Wrangler

```bash
cd apps/web
pnpm add @opennextjs/cloudflare@latest
pnpm add -D wrangler@latest
```

**Wrangler** is Cloudflare's command-line tool; it uploads your Worker.

### 7.3 Let OpenNext set itself up

Still inside `apps/web`:

```bash
pnpm exec opennextjs-cloudflare migrate
```

This creates or edits the config files for you. Afterwards, **compare each file with the versions below** and fix any differences. The versions below are what you should end up with.

**`apps/web/wrangler.jsonc`**: the Worker's settings:

```jsonc
{
  "$schema": "node_modules/wrangler/config-schema.json",
  "name": "turfifa-web",
  "main": ".open-next/worker.js",
  "compatibility_date": "2026-10-01",
  "compatibility_flags": ["nodejs_compat", "global_fetch_strictly_public"],
  "assets": {
    "directory": ".open-next/assets",
    "binding": "ASSETS"
  },
  "services": [
    {
      "binding": "WORKER_SELF_REFERENCE",
      "service": "turfifa-web"
    }
  ],
  "observability": {
    "enabled": true
  }
}
```

- `name`: becomes the URL (`turfifa-web.<subdomain>.workers.dev`). The `service` under `services` **must be the same name**.
- `compatibility_date`: which version of Cloudflare's runtime to use. Keep the date `migrate` wrote. If Wrangler ever says the date is "in the future" or unsupported, pick an earlier one.
- `nodejs_compat`: lets Next.js use Node.js built-ins. **Required.**
- `observability`: turns on logs and CPU-time charts in the dashboard (needed for Part 8.3).

**`apps/web/open-next.config.ts`**:

```ts
import { defineCloudflareConfig } from "@opennextjs/cloudflare";

export default defineCloudflareConfig({});
```

The empty config means "no cache storage for ISR". `revalidate` pages still work, but each instance re-renders more often. That's fine to start. Caching with Workers KV (free, no card) can be added later; avoid R2 for this, because enabling R2 asks for a payment method even on the free tier.

**`apps/web/next.config.ts`**: `migrate` adds two lines at the bottom. The full file should look like:

```ts
import type { NextConfig } from "next";

const apiOrigin = process.env.API_ORIGIN;

const nextConfig: NextConfig = {
  reactCompiler: true,
  transpilePackages: ["@turfifa/contracts"],

  async rewrites() {
    if (!apiOrigin) return [];
    return [
      { source: "/api/:path*", destination: `${apiOrigin}/api/:path*` },
      { source: "/trpc/:path*", destination: `${apiOrigin}/trpc/:path*` },
    ];
  },
};

export default nextConfig;

// Lets `next dev` use Cloudflare features (env, bindings) locally.
import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";
initOpenNextCloudflareForDev();
```

**`apps/web/.dev.vars`**: local-only variables for the Cloudflare preview (ignored by Git):

```bash
NEXTJS_ENV=development
```

### 7.4 Add the scripts

In `apps/web/package.json`, make `"scripts"` contain these (keep `dev`, `build`, `start`, `lint`, `check-types`; delete any `preview`/`deploy`/`upload` scripts `migrate` added, since these replace them):

```json
"cf:build": "opennextjs-cloudflare build",
"cf:preview": "opennextjs-cloudflare build && opennextjs-cloudflare preview",
"cf:deploy": "opennextjs-cloudflare build && opennextjs-cloudflare deploy",
"cf:typegen": "wrangler types --env-interface CloudflareEnv cloudflare-env.d.ts"
```

> **Why the `cf:` prefix?** `pnpm deploy` is a **built-in pnpm command** that does something completely different (it copies a package out of the workspace). A script named plain `deploy` is easy to run by mistake as `pnpm deploy`. The prefix avoids that.

### 7.5 Cache static files for a year

Next.js gives every JS and CSS file a unique hashed name, so they can be cached forever. Create `apps/web/public/_headers` (create the `public/` folder if it doesn't exist):

```text
/_next/static/*
  Cache-Control: public,max-age=31536000,immutable
```

### 7.6 Try it locally in the real Cloudflare runtime

Back at the repo root:

```bash
cd ../..
pnpm web:preview
```

This builds the Worker and runs it locally in `workerd`, Cloudflare's actual runtime, usually at <http://localhost:8787>.

✅ **Check:** click through `/`, `/explore`, `/about`, `/contact`, `/auth/login` and a dashboard page. Things that work in `pnpm web:dev` but break here are Cloudflare-specific; see the troubleshooting table at the end.

```bash
git add -A
git commit -m "feat(web): Cloudflare Workers deployment via OpenNext"
```

---

## Part 8 — First deploy (from your computer)

### 8.1 Log Wrangler in to your account

```bash
pnpm --filter @turfifa/web exec wrangler login
```

A browser window opens. Click **Allow**.

### 8.2 Deploy

```bash
pnpm web:deploy
```

At the end you'll see something like:

```text
Total Upload: 9214.33 KiB / gzip: 1873.51 KiB
Uploaded turfifa-web (4.12 sec)
Deployed turfifa-web triggers
  https://turfifa-web.<subdomain>.workers.dev
```

Open the URL. **Your site is live.** 🎉

### 8.3 Check the two free-plan limits

**Size:** look at the **`gzip:`** number in the deploy output. It must be under **3072 KiB** (3 MiB).

- Under ~2500 KiB: comfortable.
- 2500–3072 KiB: fine, but avoid adding big libraries. Revisit Part 5.3.
- Over the limit: the upload fails. Remove or lazy-load heavy dependencies (Part 5), then redeploy.

**CPU time:**

1. Visit your main pages on the live site a few times each.
2. Dashboard → **Workers & Pages** → `turfifa-web` → **Observability** (or **Metrics**).
3. Look at **CPU time**. The median should be well below 10 ms. Occasional spikes on the first request after a deploy are normal.
4. Requests that hit the limit fail with **error 1102**, visible as errors in that same dashboard.

To watch live requests and errors from the terminal:

```bash
pnpm --filter @turfifa/web exec wrangler tail
```

If one page keeps hitting 1102, make it static or cached (Part 5.4), or move the heavy part to the browser (`"use client"` + React Query).

---

## Part 9 — Automatic deploys on every push (Workers Builds)

Deploying from your laptop works, but it's nicer when pushing to `main` deploys by itself. Cloudflare's **Workers Builds** does this for free.

### 9.1 Merge your branch first

```bash
git push -u origin chore/monorepo
```

Open a pull request on GitHub, check the diff, and merge it into `main`.

### 9.2 Connect the repo

1. Dashboard → **Workers & Pages** → `turfifa-web` (it exists because of Part 8) → **Settings** → **Build**.
2. **Connect** → choose **GitHub** → authorize Cloudflare → select `SCIC-A03-TURFifa`.
3. Fill in:

| Setting | Value |
|---|---|
| Branch | `main` |
| **Root directory** | `apps/web` |
| **Build command** | `pnpm run cf:build` |
| **Deploy command** | `pnpm exec opennextjs-cloudflare deploy` |

4. Under **Build variables**, add:

| Name | Value |
|---|---|
| `NEXT_PUBLIC_SITE_URL` | `https://turfifa-web.<subdomain>.workers.dev` |
| `SKIP_DEPENDENCY_INSTALL` | *(leave unset unless troubleshooting below tells you to)* |

Add `API_ORIGIN` here too once the backend is on Render.

5. **Save**, then trigger a build (push any small commit, or click **Retry build**).

> **Important:** the Worker name in `wrangler.jsonc` (`turfifa-web`) must match the Worker's name in the dashboard, or the build fails with a name-mismatch error.

### 9.3 Preview builds for branches (optional)

In the same Build settings you can enable builds for **non-production branches**. Each pull request then gets its own preview URL, which is handy for checking changes before merging.

✅ **Check:** push a tiny visible change (e.g. a word on the About page) to `main`. Within a few minutes, the **Deployments** tab shows a new successful deploy and the live site shows the change.

---

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| `pnpm install` warns "Ignored build scripts: …" | pnpm 10 blocks install scripts by default | `pnpm approve-builds`, select the packages, re-run `pnpm install` |
| `Cannot find module` right after moving to `apps/web` | Old `node_modules` with broken symlinks | `rm -rf node_modules apps/*/node_modules packages/*/node_modules && pnpm install` |
| Turbo build can't see `API_ORIGIN` | Turbo strict env mode | Add the variable to `"env"` in `turbo.json` (Part 3.2) |
| Changed a `NEXT_PUBLIC_*` value but the site still shows the old one | It's inlined at build time | Rebuild and redeploy |
| `Your Worker exceeded the size limit of 3 MiB` | Bundle too big for the free plan | Part 5: remove unused libraries, lazy-load heavy ones, check nothing imports a whole icon set or a large JSON file |
| Live site shows **error 1102** | A request used more than ~10 ms CPU | Make that page static/cached, or render the heavy part in the browser (Part 5.4) |
| `pnpm web:preview` works but a page fails only on Cloudflare | Code relies on something Workers don't provide (e.g. writing files to disk) | Check `wrangler tail` for the real error; Workers have no writable file system |
| Workers Builds can't find pnpm, or installs with the wrong version | Build image didn't pick up `packageManager` | Add build variable `PNPM_VERSION=10.12.4`. If install still fails, set `SKIP_DEPENDENCY_INSTALL=1` and change the build command to `cd ../.. && corepack enable && pnpm install --frozen-lockfile && cd apps/web && pnpm run cf:build` |
| Workers Builds uses the wrong Node version | `.node-version` missing | Make sure `.node-version` (Part 2.5) is committed, or add build variable `NODE_VERSION=24` |
| `compatibility_date` error from Wrangler | Date newer than your Wrangler supports | Use an earlier date in `wrangler.jsonc`, or update Wrangler |
| Fonts fail during the build | `next/font/google` downloads fonts at build time | Retry the build (usually a temporary network hiccup) |
| `EPERM` / symlink errors during install | The external "New Volume" drive's file system | Clone the repo into your home folder and work there (Part 0) |

---

## Final checklist

- [ ] App lives in `apps/web`, package name `@turfifa/web`
- [ ] Root has `turbo.json`, `.gitignore`, `.node-version`, a single `pnpm-lock.yaml`
- [ ] No `frontend/`, no root `public/`, no tracked `apps/web/dev/`
- [ ] `pnpm build` passes, and the second run says `FULL TURBO`
- [ ] `pnpm lint` and `pnpm check-types` pass
- [ ] `@turfifa/contracts` imports work in the web app
- [ ] `better-auth` and `framer-motion` removed
- [ ] `.env.example` committed; `.env.local` and `.dev.vars` ignored
- [ ] `pnpm web:preview` works locally
- [ ] Live at `https://turfifa-web.<subdomain>.workers.dev`
- [ ] Gzip size under 3072 KiB; CPU-time median well under 10 ms
- [ ] Pushing to `main` redeploys automatically

## What comes next

- **Step 1:** scaffold `apps/api` (NestJS 12) and `packages/db` (Drizzle), deploy the API to Render free, then set `API_ORIGIN` so the `/api` proxy from Part 6.3 switches on.
- Update the PRD's hosting tables (§1.8 and §20) to say **Cloudflare Workers** instead of Vercel.
