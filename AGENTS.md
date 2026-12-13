# Calque — Agent Instructions

Calque is a zero-backend Chromium MV3 extension for live DOM design review synced directly to GitHub Pull Request comments.

## Shipping workflow: commit & push directly to `main`

For this repository, **ship completed, verified work directly to `main`** — do **not** create a feature branch, do **not** open a draft PR, and do **not** wait for a separate prompt to commit or push once your task is done (unless the user explicitly asks for a branch or PR).

Multiple agent threads may work on Calque in parallel, so always follow this exact ship sequence:

1. **Verify before committing:**
   ```sh
   pnpm typecheck   # tsc --noEmit
   pnpm test        # vitest run
   ```
   For UI/motion changes, also check:
   - Every Motion `layout` / `layoutId` has an explicit `layoutDependency` scoped to the exact state/order key that should animate.
   - Never use `AnimatePresence mode="popLayout"` inside `src/content/` (Shadow DOM — `[data-motion-pop-id]` styles inject into `document.head` and break layout). Use CSS `inline-grid` (`grid-area: 1 / 1`) with invisible sizers or `mode="sync"`.
   - No unreserved dynamic badges/labels shifting siblings in horizontal bars.
   - Never leak `githubToken` or `linearApiKey` to content scripts (`TRUSTED_CONTEXTS` / `isExtensionPageSender` in `src/background/index.ts`).
   - Never commit private company URLs, domains, slugs, or secrets in source code.

2. **Commit directly on `main`:**
   Stage only your changed files (never `dist/` or `artifacts/` — both are gitignored) and commit with a clear message.

3. **Build release, package, and restore dev `dist/`** (version is commit-counted from `git` via `scripts/version.ts`, so build *after* committing):
   ```sh
   pnpm build:release   # clean production build (no dev-reload code)
   pnpm package         # writes artifacts/calque-chrome-v<ver>.zip & verifies release invariants
   pnpm build:dev       # restores dev hot-reload in local unpacked dist/ for automatic Chrome reload
   ```
   **Important:** Always finish with `pnpm build:dev` so the user's locally loaded unpacked `dist/` keeps `__PINPR_DEV__ = true` and auto-reloads on tab/window focus without manual reloads in `chrome://extensions`.

4. **Push fast-forward to `origin/main`:**
   - Use `~/.local/bin/agent-push` when present (fallback: `git push origin main`).
   - Always preview first with `~/.local/bin/agent-push --dry-run main` and confirm it prints `(fast-forward)` (0 dropped remote commits). **Never** force-push over another thread's commits on `main`.
   - If the push is rejected or shows a non-fast-forward because another thread pushed to `main` while you worked:
     ```sh
     git fetch origin main
     git rebase origin/main
     pnpm typecheck && pnpm test
     pnpm build:release && pnpm package && pnpm build:dev
     ~/.local/bin/agent-push --dry-run main
     ~/.local/bin/agent-push main
     ```
   - **If you are running in a git worktree on a non-`main` branch:** rebase your branch onto `origin/main` and re-run `pnpm typecheck && pnpm test`. If the primary checkout on `main` has a clean working tree (`git -C <main-root> status --porcelain` is empty), fast-forward it (`git -C <main-root> merge --ff-only <branch>`), run `pnpm build:release && pnpm package && pnpm build:dev` there so `dist/` stays up to date with hot reload enabled, and push `main` with `agent-push main`. If the primary checkout has uncommitted edits from another thread, do not touch its working tree — tell the user your commit SHA so they can merge it when ready.

5. **Report the shipped release** concisely with the version (`v0.2.x`), commit link, and test count (hot reload picks up `dist/` automatically when focusing Chrome).
