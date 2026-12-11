import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  analyzePrFiles,
  buildDemoPrImpact,
  extractRouteFromFilePath,
  matchesImpactedRoute,
} from '../shared/diff-analyzer';
import type { PrChangedFile, PrRef } from '../shared/types';
import { PINPR_HOST_ID } from '../content/anchor';
import { projectImpactElements, scanPageForPrImpact } from '../content/impact';

const TEST_PR: PrRef = {
  owner: 'mistralai',
  repo: 'dashboard',
  prNumber: 80742,
};

function mockVisibleRect(
  el: HTMLElement,
  rect: { left: number; top: number; width: number; height: number }
): ReturnType<typeof vi.spyOn> {
  const fullRect: DOMRect = {
    x: rect.left,
    y: rect.top,
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height,
    right: rect.left + rect.width,
    bottom: rect.top + rect.height,
    toJSON: () => ({}),
  };
  return vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(fullRect);
}

describe('diff-analyzer', () => {
  describe('extractRouteFromFilePath', () => {
    it('extracts Next.js App Router routes stripping (group) segments', () => {
      expect(
        extractRouteFromFilePath(
          'ts/apps/settings-manager/src/app/(dashboard)/prototype/groups/page.tsx'
        )
      ).toEqual({
        route: '/prototype/groups',
        isDynamic: false,
      });

      expect(extractRouteFromFilePath('src/app/page.tsx')).toEqual({
        route: '/',
        isDynamic: false,
      });
    });

    it('maps co-located _components files to their parent App Router route', () => {
      expect(
        extractRouteFromFilePath(
          'ts/apps/settings-manager/src/app/(basic-layout)/members/_components/GroupHeader.tsx'
        )
      ).toEqual({
        route: '/members',
        isDynamic: false,
      });
    });

    it('detects dynamic [id] and catch-all [...slug] segments in App Router', () => {
      expect(extractRouteFromFilePath('src/app/groups/[id]/page.tsx')).toEqual({
        route: '/groups/[id]',
        isDynamic: true,
      });

      expect(extractRouteFromFilePath('src/app/docs/[...slug]/page.tsx')).toEqual({
        route: '/docs/[...slug]',
        isDynamic: true,
      });
    });

    it('extracts Next.js Pages Router routes and skips special files', () => {
      expect(extractRouteFromFilePath('src/pages/api-keys/index.tsx')).toEqual({
        route: '/api-keys',
        isDynamic: false,
      });

      expect(extractRouteFromFilePath('src/pages/users/[id].tsx')).toEqual({
        route: '/users/[id]',
        isDynamic: true,
      });

      expect(extractRouteFromFilePath('src/pages/_app.tsx')).toBeNull();
      expect(extractRouteFromFilePath('src/pages/api/health.ts')).toBeNull();
    });

    it('extracts Vite / Remix / React Router routes', () => {
      expect(extractRouteFromFilePath('src/routes/members.tsx')).toEqual({
        route: '/members',
        isDynamic: false,
      });

      expect(extractRouteFromFilePath('app/routes/groups.$id.tsx')).toEqual({
        route: '/groups/[id]',
        isDynamic: true,
      });
    });

    it('returns null for backend Python files, tests, API route handlers, and lockfiles', () => {
      expect(extractRouteFromFilePath('dashboard/dashboard/users/group/views.py')).toBeNull();
      expect(extractRouteFromFilePath('albe/services/rbac/checker.py')).toBeNull();
      expect(extractRouteFromFilePath('src/app/api/groups/route.ts')).toBeNull();
      expect(extractRouteFromFilePath('src/app/groups/page.test.tsx')).toBeNull();
      expect(extractRouteFromFilePath('pnpm-lock.yaml')).toBeNull();
    });
  });

  describe('matchesImpactedRoute', () => {
    it('matches exact static routes and normalizes trailing slashes', () => {
      expect(matchesImpactedRoute('/prototype/groups', '/prototype/groups')).toBe(true);
      expect(matchesImpactedRoute('/prototype/groups/', '/prototype/groups')).toBe(true);
      expect(matchesImpactedRoute('/api-keys', '/prototype/groups')).toBe(false);
    });

    it('strips query strings and hashes before matching', () => {
      expect(
        matchesImpactedRoute('/prototype/groups?tab=members&sort=asc#list', '/prototype/groups')
      ).toBe(true);
      expect(matchesImpactedRoute('/groups/grp-42?view=audit', '/groups/[id]')).toBe(true);
    });

    it('matches dynamic [id] segments', () => {
      expect(matchesImpactedRoute('/groups/grp_123', '/groups/[id]')).toBe(true);
      expect(matchesImpactedRoute('/groups', '/groups/[id]')).toBe(false);
      expect(matchesImpactedRoute('/groups/grp_123/members', '/groups/[id]')).toBe(false);
    });

    it('matches catch-all [...slug] and optional catch-all [[...slug]] wildcards', () => {
      expect(matchesImpactedRoute('/docs/auth/sso', '/docs/[...slug]')).toBe(true);
      expect(matchesImpactedRoute('/docs/intro', '/docs/[...slug]')).toBe(true);
      expect(matchesImpactedRoute('/docs', '/docs/[...slug]')).toBe(false);

      expect(matchesImpactedRoute('/docs', '/docs/[[...slug]]')).toBe(true);
      expect(matchesImpactedRoute('/docs/auth/scim', '/docs/[[...slug]]')).toBe(true);
    });
  });

  describe('analyzePrFiles', () => {
    it('extracts source, component, attribute, and copy signals with hunk snippets and routes', () => {
      const files: PrChangedFile[] = [
        {
          filename: 'src/app/(dashboard)/prototype/groups/_components/GroupToolbar.tsx',
          status: 'added',
          additions: 24,
          deletions: 0,
          changes: 24,
          patch: [
            '@@ -0,0 +1,12 @@',
            '+export function GroupToolbar() {',
            '+  return (',
            '+    <div className="group-toolbar">',
            '+      <input placeholder="Filter groups by name" aria-label="Search groups" />',
            '+      <button data-testid="create-group-btn">Create group</button>',
            '+    </div>',
            '+  );',
            '+}',
          ].join('\n'),
        },
        {
          filename: 'src/styles/groups.css',
          status: 'modified',
          additions: 6,
          deletions: 1,
          changes: 7,
          patch: [
            '@@ -10,4 +10,8 @@',
            '-.old-box { padding: 4px; }',
            '+.group-summary-banner {',
            '+  display: flex;',
            '+  padding: 12px;',
            '+}',
          ].join('\n'),
        },
        {
          filename: 'messages/en.json',
          status: 'modified',
          additions: 3,
          deletions: 1,
          changes: 4,
          patch: [
            '@@ -22,3 +22,5 @@',
            '-  "groups.empty": "No groups",',
            '+  "groups.empty": "Create your first user group",',
            '+  "groups.syncBadge": "SCIM synced",',
          ].join('\n'),
        },
        {
          filename: 'src/app/(dashboard)/prototype/groups/_components/GroupToolbar.test.tsx',
          status: 'added',
          additions: 30,
          deletions: 0,
          changes: 30,
          patch: '@@ -0,0 +1,4 @@\n+<button data-testid="should-be-ignored">Test only</button>',
        },
        {
          filename: 'dashboard/dashboard/users/group/views.py',
          status: 'modified',
          additions: 15,
          deletions: 3,
          changes: 18,
          patch: '@@ -40,2 +40,5 @@\n+def create_group(name: str): pass',
        },
        {
          filename: 'pnpm-lock.yaml',
          status: 'modified',
          additions: 120,
          deletions: 40,
          changes: 160,
          patch: '@@ -1,2 +1,4 @@\n+lockfileVersion: 9.0',
        },
      ];

      const summary = analyzePrFiles(TEST_PR, files, true);

      expect(summary.pr).toEqual(TEST_PR);
      expect(summary.truncated).toBe(true);
      expect(summary.files).toHaveLength(6);

      // Route extracted from App Router co-located component
      expect(summary.routes).toEqual([
        {
          route: '/prototype/groups',
          files: ['src/app/(dashboard)/prototype/groups/_components/GroupToolbar.tsx'],
          isDynamic: false,
        },
      ]);

      // Source signal
      const sourceSig = summary.signals.find(
        (s) =>
          s.kind === 'source' &&
          s.filename === 'src/app/(dashboard)/prototype/groups/_components/GroupToolbar.tsx'
      );
      expect(sourceSig).toBeDefined();
      expect(sourceSig?.hunkSnippet).toContain('+export function GroupToolbar()');
      expect(sourceSig?.lineNumber).toBe(1);

      // Component signal
      expect(
        summary.signals.some((s) => s.kind === 'component' && s.value === 'GroupToolbar')
      ).toBe(true);

      // Attribute signals: data-testid, aria-label, placeholder, css-class
      expect(
        summary.signals.some(
          (s) => s.kind === 'attribute' && s.attrType === 'testid' && s.value === 'create-group-btn'
        )
      ).toBe(true);
      expect(
        summary.signals.some(
          (s) =>
            s.kind === 'attribute' && s.attrType === 'aria-label' && s.value === 'Search groups'
        )
      ).toBe(true);
      expect(
        summary.signals.some(
          (s) =>
            s.kind === 'attribute' &&
            s.attrType === 'placeholder' &&
            s.value === 'Filter groups by name'
        )
      ).toBe(true);
      expect(
        summary.signals.some(
          (s) =>
            s.kind === 'attribute' &&
            s.attrType === 'css-class' &&
            s.value === 'group-summary-banner'
        )
      ).toBe(true);

      // Copy signals from JSX text & messages/en.json
      expect(
        summary.signals.some((s) => s.kind === 'copy' && s.value === 'Create group')
      ).toBe(true);
      expect(
        summary.signals.some(
          (s) =>
            s.kind === 'copy' &&
            s.filename === 'messages/en.json' &&
            s.value === 'Create your first user group'
        )
      ).toBe(true);

      // Skips test files, lockfiles, and backend Python files from DOM signals
      expect(summary.signals.some((s) => s.value === 'should-be-ignored')).toBe(false);
      expect(summary.signals.some((s) => s.filename === 'pnpm-lock.yaml')).toBe(false);
      expect(
        summary.signals.some((s) => s.filename === 'dashboard/dashboard/users/group/views.py')
      ).toBe(false);
    });
  });

  describe('buildDemoPrImpact', () => {
    it('returns valid routes, files, and DOM signals matching the playground', () => {
      const demoPr: PrRef = { owner: 'acme', repo: 'design-system', prNumber: 42, isDemo: true };
      const summary = buildDemoPrImpact(demoPr);

      expect(summary.pr).toEqual(demoPr);
      expect(summary.files.length).toBeGreaterThanOrEqual(5);
      expect(summary.routes.map((r) => r.route)).toEqual(['/members', '/api-keys', '/roles']);
      expect(summary.signals.some((s) => s.kind === 'source')).toBe(true);
      expect(summary.signals.some((s) => s.kind === 'component')).toBe(true);
      expect(
        summary.signals.some(
          (s) => s.kind === 'attribute' && s.attrType === 'testid' && s.value === 'invite-member-btn'
        )
      ).toBe(true);
      expect(
        summary.signals.some(
          (s) => s.kind === 'attribute' && s.attrType === 'testid' && s.value === 'role-trigger-m1'
        )
      ).toBe(true);
      expect(
        summary.signals.some(
          (s) => s.kind === 'attribute' && s.attrType === 'testid' && s.value === 'create-apikey-btn'
        )
      ).toBe(true);
      expect(
        summary.signals.some((s) => s.kind === 'copy' && s.value === 'Send Invitation')
      ).toBe(true);
    });
  });
});

describe('impact DOM scanner', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1280);
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(800);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('matches data-calque-source, data-testid, aria-label, and visible copy text', async () => {
    document.body.innerHTML = `
      <main>
        <section data-calque-source="src/components/GroupHeader.tsx:18">
          <h1>Groups</h1>
        </section>
        <button data-testid="invite-btn">Invite</button>
        <input aria-label="Filter members by email" />
        <span class="pill">SCIM synced</span>
      </main>
    `;

    const headerEl = document.querySelector<HTMLElement>('[data-calque-source]')!;
    const inviteEl = document.querySelector<HTMLElement>('[data-testid="invite-btn"]')!;
    const inputEl = document.querySelector<HTMLElement>('[aria-label="Filter members by email"]')!;
    const copyEl = document.querySelector<HTMLElement>('.pill')!;

    mockVisibleRect(headerEl, { left: 20, top: 20, width: 300, height: 48 });
    mockVisibleRect(inviteEl, { left: 20, top: 100, width: 120, height: 36 });
    mockVisibleRect(inputEl, { left: 20, top: 170, width: 240, height: 34 });
    mockVisibleRect(copyEl, { left: 20, top: 230, width: 100, height: 24 });

    const files: PrChangedFile[] = [
      {
        filename: 'src/components/GroupHeader.tsx',
        status: 'added',
        additions: 20,
        deletions: 0,
        changes: 20,
        patch: '@@ -0,0 +1,5 @@\n+export function GroupHeader() { return <section><h1>Groups</h1></section>; }',
      },
      {
        filename: 'src/components/InviteButton.tsx',
        status: 'modified',
        additions: 4,
        deletions: 1,
        changes: 5,
        patch: '@@ -12,2 +12,4 @@\n+<button data-testid="invite-btn">Invite</button>',
      },
      {
        filename: 'src/components/MemberSearch.tsx',
        status: 'modified',
        additions: 3,
        deletions: 1,
        changes: 4,
        patch: '@@ -8,2 +8,3 @@\n+<input aria-label="Filter members by email" />',
      },
      {
        filename: 'messages/en.json',
        status: 'modified',
        additions: 1,
        deletions: 0,
        changes: 1,
        patch: '@@ -4,1 +4,2 @@\n+  "badge.scim": "SCIM synced",',
      },
    ];

    const summary = analyzePrFiles(TEST_PR, files);
    const matches = await scanPageForPrImpact(summary, '/groups');

    expect(matches).toHaveLength(4);
    expect(matches.map((m) => m.element)).toEqual([headerEl, inviteEl, inputEl, copyEl]);

    expect(matches[0]?.kind).toBe('source');
    expect(matches[0]?.confidence).toBe('high');
    expect(matches[0]?.lineNumber).toBe(18);

    expect(matches[1]?.kind).toBe('attribute');
    expect(matches[1]?.attrType).toBe('testid');
    expect(matches[1]?.matchedValue).toBe('invite-btn');
    expect(matches[1]?.confidence).toBe('high');

    expect(matches[2]?.kind).toBe('attribute');
    expect(matches[2]?.attrType).toBe('aria-label');
    expect(matches[2]?.matchedValue).toBe('Filter members by email');
    expect(matches[2]?.confidence).toBe('high');

    expect(matches[3]?.kind).toBe('copy');
    expect(matches[3]?.matchedValue).toBe('SCIM synced');
    expect(matches[3]?.confidence).toBe('medium');
  });

  it('deduplicates nested parent/child matches belonging to the same file', async () => {
    document.body.innerHTML = `
      <div data-testid="role-card-wrapper">
        <button data-testid="role-card-action">Assign role</button>
      </div>
    `;

    const parentEl = document.querySelector<HTMLElement>('[data-testid="role-card-wrapper"]')!;
    const childEl = document.querySelector<HTMLElement>('[data-testid="role-card-action"]')!;
    mockVisibleRect(parentEl, { left: 40, top: 40, width: 320, height: 140 });
    mockVisibleRect(childEl, { left: 60, top: 80, width: 120, height: 34 });

    const files: PrChangedFile[] = [
      {
        filename: 'src/components/RoleCard.tsx',
        status: 'modified',
        additions: 8,
        deletions: 2,
        changes: 10,
        patch: [
          '@@ -10,2 +10,6 @@',
          '+<div data-testid="role-card-wrapper">',
          '+  <button data-testid="role-card-action">Assign role</button>',
          '+</div>',
        ].join('\n'),
      },
    ];

    const summary = analyzePrFiles(TEST_PR, files);
    const matches = await scanPageForPrImpact(summary, '/roles');

    expect(matches).toHaveLength(1);
    expect(matches[0]?.element).toBe(childEl);
    expect(matches[0]?.matchedValue).toBe('role-card-action');
  });

  it('skips elements inside #pinpr-extension-root', async () => {
    document.body.innerHTML = `
      <div id="${PINPR_HOST_ID}">
        <button data-testid="create-group-btn">Create group</button>
      </div>
      <main>
        <button data-testid="create-group-btn">Create group</button>
      </main>
    `;

    const extensionBtn = document.querySelector<HTMLElement>(
      `#${PINPR_HOST_ID} [data-testid="create-group-btn"]`
    )!;
    const hostBtn = document.querySelector<HTMLElement>('main [data-testid="create-group-btn"]')!;
    mockVisibleRect(extensionBtn, { left: 10, top: 10, width: 120, height: 32 });
    mockVisibleRect(hostBtn, { left: 10, top: 90, width: 120, height: 32 });

    const files: PrChangedFile[] = [
      {
        filename: 'src/components/CreateGroupButton.tsx',
        status: 'added',
        additions: 5,
        deletions: 0,
        changes: 5,
        patch: '@@ -0,0 +1,2 @@\n+<button data-testid="create-group-btn">Create group</button>',
      },
    ];

    const summary = analyzePrFiles(TEST_PR, files);
    const matches = await scanPageForPrImpact(summary, '/groups');

    expect(matches).toHaveLength(1);
    expect(matches[0]?.element).toBe(hostBtn);
  });

  it('updates bounding rects and drops disconnected elements in projectImpactElements', async () => {
    document.body.innerHTML = `
      <button data-testid="btn-a">Save</button>
      <button data-testid="btn-b">Delete</button>
    `;

    const btnA = document.querySelector<HTMLElement>('[data-testid="btn-a"]')!;
    const btnB = document.querySelector<HTMLElement>('[data-testid="btn-b"]')!;
    const spyA = mockVisibleRect(btnA, { left: 20, top: 40, width: 100, height: 32 });
    mockVisibleRect(btnB, { left: 20, top: 100, width: 100, height: 32 });

    const files: PrChangedFile[] = [
      {
        filename: 'src/components/Actions.tsx',
        status: 'modified',
        additions: 4,
        deletions: 0,
        changes: 4,
        patch:
          '@@ -1,1 +1,3 @@\n+<button data-testid="btn-a">Save</button>\n+<button data-testid="btn-b">Delete</button>',
      },
    ];

    const summary = analyzePrFiles(TEST_PR, files);
    const matches = await scanPageForPrImpact(summary, '/actions');
    expect(matches).toHaveLength(2);

    // Simulate scroll shifting btnA down and removing btnB from DOM
    spyA.mockReturnValue({
      x: 20,
      y: 190,
      left: 20,
      top: 190,
      width: 100,
      height: 32,
      right: 120,
      bottom: 222,
      toJSON: () => ({}),
    });
    btnB.remove();

    const querySpy = vi.spyOn(document, 'querySelectorAll');
    const projected = projectImpactElements(matches);

    expect(querySpy).not.toHaveBeenCalled();
    expect(projected).toHaveLength(1);
    expect(projected[0]?.element).toBe(btnA);
    expect(projected[0]?.rect.top).toBe(190);
    expect(projected[0]?.rect.left).toBe(20);
  });
});
