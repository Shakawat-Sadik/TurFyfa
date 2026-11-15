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