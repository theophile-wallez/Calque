# Calque — Zero-Backend Live PR Design Review

Calque (`theophile-wallez/calque`) is a Chromium (MV3) extension that lets designers and engineers annotate preview deployments directly on the live DOM — with **interaction freeze**, **automatic action replay**, **motion & frame-drop profiling**, and a **design token inspector** — synced directly to **GitHub Pull Request comments** with **zero backend**.

---

## Features

- **GitHub-as-a-DB (Zero Infra):** Each pin thread is stored as a single readable GitHub PR comment (`<!-- calque:v1 ... -->`). Replies and status updates `PATCH` the comment by default and automatically fall back to lightweight `<!-- calque:reply-to:<pinId> -->` / `<!-- calque:status-for:<pinId> -->` comments on HTTP `403` (for collaborators without repo Write permission). Conditional `If-None-Match` (`ETag`) polling returns `304 Not Modified` when unchanged (0 rate-limit cost). Legacy `pinpr:v1` markers remain backwards-compatible.
- **Pending Review Batch Mode (default):** Stage multiple pins and drawing remarks locally across routes and page reloads, review all drafts in one place, and submit your entire review at once with an optional summary note on the PR — or use 1-click **Post now** for any individual comment (or switch to immediate posting in Settings).
- **1-Click GitHub OAuth, Device Flow & PAT Auth:** Sign in in 1 click via `chrome.identity.launchWebAuthFlow` (when paired with the optional stateless exchange worker), fall back seamlessly to an 8-character GitHub Device Flow code (zero PAT needed for designers), or paste a fine-grained PAT (`Pull requests: Read and write`).
- **Zero-Config PR Auto-Discovery & Host Learning:** Automatically discovers the matching GitHub repository for `pr-<id>` preview URLs across repos you have access to in a single GraphQL lookup, and caches the normalized preview host pattern locally so future PRs on the same preview domain resolve in 0 ms.
- **Figma-style Pins, Regions & Deep Links:** Circular avatar markers with `+N` reply count pills, click-to-pin OR click-and-drag to highlight an entire **area/region**, plus 1-click `#calque=<id>` deep links that auto-navigate, replay steps, and open the pin.
- **Drawing Annotations (`A`):** Sketch directly on the live preview with rectangles, ellipses, arrows, lines, and freehand strokes — complete with custom colors and stroke widths — with every clickable shape linked directly to a comment thread.
- **3-State Validation Lifecycle (`Open` → `Fixed · to verify` → `Resolved`):** Engineers mark pins `Fixed` (attaching the commit SHA) so designers see a dedicated **To verify** tab on their next visit.
- **Sonner-Style Notifications & Subtle Sound Chimes:** Stacked interactive toasts + optional Web Audio chime whenever a collaborator posts a new pin, reply, or status update.
- **Multi-Signal DOM Anchoring + IDE `file:line`:** Combines `data-testid`, stable `id`, CSS selector, XPath, `aria-label` + `role`, text snippet, React Fiber component hierarchy (`__reactFiber$`), and `_debugSource` clickable IDE links (`Cursor` / `VS Code` / `Zed`).
- **Freeze Mode (`Alt+F`), Slow-Motion Time Dilation (`S`), Action Replay & Motion/Frame-Drop Profiler (`R`):** Freeze open dropdowns/hover states, slow down all host-page CSS transitions, `@keyframes`, WAAPI, and JS/`motion/react` spring animations (`0.5×`, `0.25×`, `0.1×`) while keeping Calque at `1×`, replay user clicks/navigation to reveal hidden UI, and capture real `rAF` frame deltas (`>25ms` jank) with a scrubbable `0.25×`–`1×` player.
- **PR Impact / Diff Lens (`D`):** Fetches the PR's changed files and unified diff patches directly from GitHub (`GET /pulls/{pr}/files`) and highlights impacted elements on the live preview using 4 tiers (exact `_debugSource`/`data-calque-source`, attributes like `data-testid`/`aria-label`/CSS classes, batched React Fiber component names, and added JSX/i18n copy strings that work even on minified Next.js production builds!), alongside a clickable **Impacted Routes** panel, color-coded diff hunk popovers, **Pin this change** 1-click pinning, and a transparent list of unmapped/backend files.
- **Design Inspector (`I`) + Figma `Alt` Distance Ruler:** Inspect typography, colors, spacing, CSS custom properties (`--*`), and hold `Alt` (optionally clicking an element to lock it) to show redline pixel distances to parents or siblings.
- **Out-of-Scope → Linear Issue:** Turn any pin into a Linear issue in 1 click (via Linear GraphQL API when configured, or zero-config pre-filled `linear.app/new` URL).
- **Closed-Loop Claude Code Skill (`/fix-pins`):** `skills/fix-pins/SKILL.md` + `scripts/calque-cli.ts` (`pnpm calque-cli`) read open pins directly from a PR via `gh`, apply fixes, and mark each pin `Fixed` with the new commit SHA.

---

## Quick Start

### 1. Build the extension

```bash
pnpm install
pnpm build
```

### 2. Load in Chrome / Arc / Brave / Edge

1. Open `chrome://extensions`
2. Enable **Developer mode** (top right)
3. Click **Load unpacked** and select the `dist/` folder
4. Click the Calque icon → **Settings & URL Rules**:
   - Sign in with **GitHub OAuth** (1-click redirect when an Exchange Worker URL is configured, or automatic Device Flow fallback) or paste a GitHub Fine-grained PAT with **`Pull requests: Read and write`** permission (stored locally in `chrome.storage.local` only)
   - Set your default `owner` and `repo` (or customize the preview URL regex) and test it with the **Live URL Regex Tester**

### 1-Click OAuth (`chrome.identity`)

Out of the box, **Sign in with GitHub** uses GitHub Device Flow with zero backend. To enable true 1-click popup sign-in via `chrome.identity.launchWebAuthFlow` (no 8-character code to paste):

1. Deploy the stateless code-exchange worker in [`workers/oauth-exchange/README.md`](workers/oauth-exchange/README.md).
2. Add Calque's deterministic Redirect URI to your GitHub OAuth App's **Authorization callback URL**:
   `https://gnpmmikjnlkkolmaoanmdalcdciijpjn.chromiumapp.org/github`
3. Paste your deployed worker URL under **Settings → GitHub → Advanced — 1-click redirect worker & custom OAuth Client ID**. Both Settings and the Popup will automatically use the 1-click redirect flow.

### Organization Deployment (`chrome.storage.managed`)

Organizations using Google Workspace or Chrome Enterprise can pre-configure Calque's GitHub App Client ID, preview URL rules, and defaults with zero per-user setup via [`public/managed_schema.json`](public/managed_schema.json):

```json
{
  "githubOAuthClientId": { "Value": "Iv23liYourOrgGitHubAppClientId" },
  "linearWorkspaceSlug": { "Value": "your-org" },
  "urlRules": {
    "Value": [
      {
        "id": "org-preview",
        "name": "Org PR Preview",
        "enabled": true,
        "pattern": "https?://pr-(?<pr>\\d+)\\.preview\\.example\\.com",
        "defaultOwner": "your-org",
        "defaultRepo": "your-repo"
      }
    ]
  }
}
```

Managed values act as live defaults (local edits still work if a user explicitly overrides a field).

### 3. Try the Interactive Playground immediately (no GitHub token needed)

```bash
pnpm playground
```

Open `http://localhost:4173` — the playground includes:
- Multi-route SPA (`/members`, `/api-keys`, `/roles`)
- Outside-click-closing dropdowns (test **Freeze Mode `Alt+F`**)
- Invite modal & API key slide-over drawer (test **Action Replay**)
- A **"Simulate choppy menu (jank)"** toggle (test **Motion & Frame-Drop Recording `R`**)
- Open it in **two tabs** and toggle `Designer ↔ Dev` on the toolbar to watch live cross-tab sync!

---

## Keyboard Shortcuts

| Shortcut | Action |
|---|---|
| `C` | Toggle Pin placement mode |
| `A` | Toggle Drawing Annotations mode (rectangle, ellipse, arrow, line, freehand) |
| `Alt+F` | Freeze open dropdowns, popovers, and hover states |
| `S` / `Shift+S` | Toggle Slow-Motion (`0.25×`) / cycle `0.5× · 0.25× · 0.1× · 1×` |
| `R` | Start / stop Motion & Frame-Drop recording (up to 10 s) |
| `I` | Toggle Design Inspector HUD |
| `D` | Toggle PR Impact / Diff Lens (highlight changed UI & impacted routes) |
| `B` | Open / close PR Inbox drawer |
| `H` | Show / hide pin markers |
| `Esc` | Cancel active mode / unfreeze / close popover |

---

## Development & Releases

```bash
pnpm dev           # Watch mode -> dist/ with dev-only extension hot reload (no dev server / no WS)
pnpm build:dev     # One-shot dev build with hot reload enabled
pnpm build:release # Auto-versioned production minified build -> dist/ (hot reload stripped out)
pnpm package       # Zip dist/ into artifacts/calque-chrome-v<version>.zip + SHA256SUMS.txt
pnpm version:print # Print automatic commit-counted version (<BASE_VERSION>.<commits>)
pnpm calque-cli    # Inspect and mark-fixed PR annotations via gh CLI
pnpm typecheck     # Strict TypeScript check
pnpm test          # Run Vitest suite
```

- **Automatic versioning:** `src/manifest.ts` holds only `<major>.<minor>` (`BASE_VERSION`). The patch number is the number of git commits since `BASE_VERSION` last changed, so every commit on `main` gets a strictly higher version automatically (`0.2.0`, `0.2.1`, …).
- **CI & Releases:** Every push/PR runs `.github/workflows/ci.yml` and uploads the packaged extension artifact. Trigger `.github/workflows/release.yml` (`gh workflow run release.yml --ref main`) to publish the versioned `.zip` as a GitHub Release on `theophile-wallez/calque`.

In dev mode (`pnpm dev`), load `dist/` once in `chrome://extensions` (with Developer mode on). Whenever you edit files and switch back to Chrome, the background worker hashes the bundles on disk, reloads the extension automatically, and open tabs reload onto the new content script.
