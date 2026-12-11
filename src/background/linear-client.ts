import { buildPinDeepLink } from '../shared/protocol';
import type { LinearIssueLink, LinearTeam, PinThread } from '../shared/types';

const LINEAR_GRAPHQL_URL = 'https://api.linear.app/graphql';

interface LinearGraphQlError {
  message?: string;
}

interface LinearGraphQlResponse<T> {
  data?: T;
  errors?: LinearGraphQlError[];
}

interface ListTeamsPayload {
  teams?: {
    nodes?: Array<{
      id?: string;
      key?: string;
      name?: string;
    }>;
  };
}

interface CreateIssuePayload {
  issueCreate?: {
    success?: boolean;
    issue?: {
      identifier?: string;
      url?: string;
      title?: string;
    } | null;
  };
}

function buildLinearAuthHeader(apiKey: string): string {
  const trimmed = apiKey.trim();
  if (trimmed.startsWith('lin_oauth_')) {
    return `Bearer ${trimmed}`;
  }
  return trimmed;
}

async function linearGraphqlRequest<T>(
  apiKey: string,
  query: string,
  variables?: Record<string, unknown>,
  fetchImpl?: typeof fetch
): Promise<T> {
  const trimmedKey = apiKey.trim();
  if (!trimmedKey) {
    throw new Error('Linear API key is required.');
  }

  const doFetch = fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  const response = await doFetch(LINEAR_GRAPHQL_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: buildLinearAuthHeader(trimmedKey),
    },
    body: JSON.stringify({
      query,
      ...(variables !== undefined ? { variables } : {}),
    }),
  });

  let payload: LinearGraphQlResponse<T> = {};
  try {
    payload = (await response.json()) as LinearGraphQlResponse<T>;
  } catch {
    // Non-JSON error body handled below.
  }

  const firstGraphqlError = payload.errors?.find(
    (err) => typeof err.message === 'string' && err.message.trim().length > 0
  )?.message;

  if (!response.ok || firstGraphqlError) {
    throw new Error(
      firstGraphqlError || response.statusText || `Linear API request failed (${response.status})`
    );
  }

  if (!payload.data) {
    throw new Error('Linear API returned an empty response.');
  }

  return payload.data;
}

export async function listLinearTeams(
  apiKey: string,
  fetchImpl?: typeof fetch
): Promise<LinearTeam[]> {
  const query = `
    query CalqueListTeams {
      teams(first: 50) {
        nodes {
          id
          key
          name
        }
      }
    }
  `;

  const data = await linearGraphqlRequest<ListTeamsPayload>(apiKey, query, undefined, fetchImpl);
  const nodes = data.teams?.nodes ?? [];

  return nodes
    .filter(
      (node): node is { id: string; key: string; name: string } =>
        typeof node.id === 'string' &&
        node.id.length > 0 &&
        typeof node.key === 'string' &&
        node.key.length > 0 &&
        typeof node.name === 'string' &&
        node.name.length > 0
    )
    .map((node) => ({
      id: node.id,
      key: node.key,
      name: node.name,
    }));
}

function buildLinearIssueTitle(pin: PinThread): string {
  const compact = pin.body.replace(/\s+/g, ' ').trim();
  const truncated = compact.length > 72 ? compact.slice(0, 72).trimEnd() : compact;
  return `[Design] ${truncated || 'Design review feedback'}`;
}

function buildLinearIssueDescription(pin: PinThread): string {
  const route = pin.anchor.route || pin.context.route || '/';
  const deepLink = buildPinDeepLink(pin.context.url, pin.id);
  const { width, height, dpr } = pin.context.viewport;

  const lines: string[] = [];

  lines.push('### Context');
  lines.push(`- **Route:** \`${route}\``);
  lines.push(`- **Deep link:** ${deepLink}`);
  if (!pin.pr.isDemo) {
    const prUrl = `https://github.com/${pin.pr.owner}/${pin.pr.repo}/pull/${pin.pr.prNumber}`;
    const prMarkdown = `[${pin.pr.owner}/${pin.pr.repo}#${pin.pr.prNumber}](${prUrl})`;
    const commentSuffix = pin.githubCommentUrl
      ? ` · [GitHub comment](${pin.githubCommentUrl})`
      : '';
    lines.push(`- **PR:** ${prMarkdown}${commentSuffix}`);
  }
  if (pin.anchor.reactComponent) {
    lines.push(`- **React component:** \`${pin.anchor.reactComponent}\``);
  }
  if (pin.anchor.debugSource) {
    const src =
      pin.anchor.debugSource.lineNumber !== undefined
        ? `${pin.anchor.debugSource.fileName}:${pin.anchor.debugSource.lineNumber}`
        : pin.anchor.debugSource.fileName;
    lines.push(`- **Source:** \`${src}\``);
  }
  if (pin.anchor.region) {
    lines.push('- **Selection:** Area selection');
  }
  lines.push(`- **Viewport:** ${width}×${height} @ ${dpr}x (${pin.context.colorScheme})`);

  lines.push('', '### Feedback');
  lines.push(`**@${pin.author}** (${pin.createdAt}):`);
  lines.push('', pin.body.trim());

  if (pin.replies.length > 0) {
    lines.push('', '### Replies');
    for (const reply of pin.replies) {
      lines.push(`- **@${reply.author}** (${reply.createdAt}): ${reply.body}`);
    }
  }

  if (pin.replaySteps && pin.replaySteps.length > 0) {
    lines.push('', '### Reproduction Steps');
    pin.replaySteps.forEach((step, idx) => {
      const extra: string[] = [];
      if (step.key) extra.push(`key \`${step.key}\``);
      if (step.route) extra.push(`→ \`${step.route}\``);
      const suffix = extra.length > 0 ? ` (${extra.join(', ')})` : '';
      lines.push(`${idx + 1}. \`+${Math.round(step.t)}ms\` ${step.label}${suffix}`);
    });
  }

  return lines.join('\n');
}

export async function createLinearIssueFromPin(
  apiKey: string,
  teamId: string,
  pin: PinThread,
  fetchImpl?: typeof fetch
): Promise<LinearIssueLink> {
  const trimmedTeamId = teamId.trim();
  if (!trimmedTeamId) {
    throw new Error('Linear team ID is required to create an issue.');
  }

  const mutation = `
    mutation CalqueCreateIssue($input: IssueCreateInput!) {
      issueCreate(input: $input) {
        success
        issue {
          identifier
          url
          title
        }
      }
    }
  `;

  const title = buildLinearIssueTitle(pin);
  const description = buildLinearIssueDescription(pin);

  const data = await linearGraphqlRequest<CreateIssuePayload>(
    apiKey,
    mutation,
    {
      input: {
        teamId: trimmedTeamId,
        title,
        description,
      },
    },
    fetchImpl
  );

  const issue = data.issueCreate?.issue;
  if (
    !data.issueCreate?.success ||
    !issue ||
    typeof issue.identifier !== 'string' ||
    typeof issue.url !== 'string'
  ) {
    throw new Error('Linear API did not return a created issue.');
  }

  return {
    identifier: issue.identifier,
    url: issue.url,
    ...(typeof issue.title === 'string' ? { title: issue.title } : { title }),
  };
}
