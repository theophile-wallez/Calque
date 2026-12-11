---
name: fix-pins
description: Fetch open Calque design review annotations from a GitHub Pull Request, implement the requested UI/design/motion/copy fixes in the codebase, and mark each fixed pin as "fixed" (To verify) on the PR with the commit SHA.
---

# Fix Calque Design Review Annotations

Use this skill when the user wants to review and fix open Calque annotations on a GitHub Pull Request (e.g. `/fix-pins`, `/fix-pins 123`, `/fix-pins owner/repo#123`, or a GitHub PR URL).

## Workflow

### 1. Resolve the target Pull Request

Determine `<owner>/<repo>#<pr>`:
- If the user passed a PR URL (`https://github.com/owner/repo/pull/123`), `owner/repo#123`, or a bare PR number (`123`), use that.
- If no argument was provided, inspect the current branch's open PR with:
  ```bash
  gh pr view --json number,url
  ```
- If no PR is attached to the current branch, ask the user for the PR number or URL.

### 2. Fetch all open Calque annotations

- When running inside the Calque repository (where `scripts/calque-cli.ts` exists), run:
  ```bash
  npx tsx scripts/calque-cli.ts list <owner/repo#pr> --status open
  ```
  Pass `--json` if you also need the exact `id`, `anchor.debugSource`, or `githubCommentId` fields for programmatic inspection.
- When running in another repository (without `scripts/calque-cli.ts`), fetch the PR comments directly via `gh api`:
  ```bash
  gh api --paginate --slurp repos/<owner>/<repo>/issues/<pr>/comments
  ```
  Look for comments containing `<!-- calque:v1` (or legacy `<!-- pinpr:v1`) for parent pins and fold any `<!-- calque:reply-to:<pinId>` / `<!-- calque:status-for:<pinId>` (or legacy `pinpr:` equivalents) fallback comments by `pinId`, keeping pins whose latest status is `open`.

If there are no open pins, report that the PR has zero open Calque annotations and stop.

### 3. Present a concise checklist of open pins

Before editing files, show the user a short, scannable checklist of every open pin grouped or tagged by category (`design`, `motion`, `copy`, `bug`, `question`):
- Pin ID (short prefix), route, category, and author's feedback summary
- Target location: React component stack, `_debugSource` `file:line` (when present), `data-testid` / CSS selector
- Relevant computed styles / design tokens (if present)
- Reproduction steps and motion/frame-drop metrics (`avgFps`, `droppedFrames`, `maxFrameMs`) when attached

### 4. Implement fixes in the codebase

Work through each actionable pin (`design`, `motion`, `copy`, `bug`):
- Start at `anchor.debugSource` (`file:line`) or search by React component name / `data-testid` / visible text.
- Respect the project's existing design system tokens, component primitives, and motion guidelines.
- If a pin has `motionClip` frame drops (`droppedFrames > 0`), check for layout thrashing, non-composited animations, or expensive synchronous renders during the interaction.
- For pure `question` pins or genuinely ambiguous design requests, do **not** guess silently — pause and ask the user how they want to answer or handle those items while fixing clear pins.

### 5. Verify, commit (if appropriate), and mark pins as `fixed`

1. Run the project's typecheck and relevant unit tests to verify the changes.
2. Commit (and push, if the user wants it pushed or the preview needs to rebuild) — or note the current local commit SHA (`git rev-parse --short HEAD`).
3. For each fixed pin, transition its status to `fixed` so it appears under **To verify** when the designer reopens the preview:
   - Using `calque-cli.ts` (handles direct `PATCH` and automatic `403` fallback comments):
     ```bash
     npx tsx scripts/calque-cli.ts mark-fixed <owner/repo#pr> <pinId> \
       --sha <short-sha> \
       --reply "<concise explanation of what changed>"
     ```
   - Or, outside the Calque repo, update the parent comment's `<!-- calque:v1 ... -->` payload (`status: "fixed"`, `fixedBy`, `fixedAt`, `fixedCommitSha`) via `gh api --method PATCH repos/<owner>/<repo>/issues/comments/<commentId>`, falling back to posting a `<!-- calque:status-for:<pinId> ... -->` comment if GitHub returns HTTP 403.
4. Summarize the fixed pins (with commit SHA) and any remaining open questions in a brief closing reply.
