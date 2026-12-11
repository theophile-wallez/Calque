import type { DeviceFlowStartResult } from '../shared/types';

const GITHUB_DEVICE_CODE_URL = 'https://github.com/login/device/code';
const GITHUB_ACCESS_TOKEN_URL = 'https://github.com/login/oauth/access_token';
const DEVICE_CODE_GRANT_TYPE = 'urn:ietf:params:oauth:grant-type:device_code';

export interface DeviceFlowPollResult {
  status: 'authorized' | 'pending' | 'slow_down' | 'expired' | 'denied';
  accessToken?: string;
  interval?: number;
  error?: string;
}

interface GithubDeviceCodeDto {
  device_code?: string;
  user_code?: string;
  verification_uri?: string;
  expires_in?: number;
  interval?: number;
  error?: string;
  error_description?: string;
}

interface GithubDeviceTokenDto {
  access_token?: string;
  token_type?: string;
  scope?: string;
  error?: string;
  error_description?: string;
  interval?: number;
}

function resolveFetch(fetchImpl?: typeof fetch): typeof fetch {
  return fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
}

export async function startGithubDeviceFlow(
  clientId: string,
  fetchImpl?: typeof fetch
): Promise<DeviceFlowStartResult> {
  const trimmedClientId = clientId.trim();
  if (!trimmedClientId) {
    throw new Error('GitHub OAuth Client ID is required to start Device Flow.');
  }

  const body = new URLSearchParams({
    client_id: trimmedClientId,
    scope: 'repo',
  }).toString();

  const response = await resolveFetch(fetchImpl)(GITHUB_DEVICE_CODE_URL, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body,
  });

  let data: GithubDeviceCodeDto = {};
  try {
    data = (await response.json()) as GithubDeviceCodeDto;
  } catch {
    // Non-JSON error body handled below.
  }

  if (!response.ok || data.error) {
    const message =
      data.error_description ||
      data.error ||
      response.statusText ||
      `GitHub Device Flow request failed (${response.status})`;
    throw new Error(message);
  }

  if (
    typeof data.device_code !== 'string' ||
    data.device_code.length === 0 ||
    typeof data.user_code !== 'string' ||
    data.user_code.length === 0 ||
    typeof data.verification_uri !== 'string' ||
    data.verification_uri.length === 0
  ) {
    throw new Error('GitHub Device Flow returned an incomplete response.');
  }

  return {
    deviceCode: data.device_code,
    userCode: data.user_code,
    verificationUri: data.verification_uri,
    expiresIn: typeof data.expires_in === 'number' && data.expires_in > 0 ? data.expires_in : 900,
    interval: typeof data.interval === 'number' && data.interval > 0 ? data.interval : 5,
  };
}

export async function pollGithubDeviceFlow(
  clientId: string,
  deviceCode: string,
  fetchImpl?: typeof fetch
): Promise<DeviceFlowPollResult> {
  const trimmedClientId = clientId.trim();
  const trimmedDeviceCode = deviceCode.trim();
  if (!trimmedClientId || !trimmedDeviceCode) {
    throw new Error('Both GitHub OAuth Client ID and device code are required to poll Device Flow.');
  }

  const body = new URLSearchParams({
    client_id: trimmedClientId,
    device_code: trimmedDeviceCode,
    grant_type: DEVICE_CODE_GRANT_TYPE,
  }).toString();

  const response = await resolveFetch(fetchImpl)(GITHUB_ACCESS_TOKEN_URL, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body,
  });

  let data: GithubDeviceTokenDto = {};
  try {
    data = (await response.json()) as GithubDeviceTokenDto;
  } catch {
    if (!response.ok) {
      throw new Error(response.statusText || `GitHub Device Flow polling failed (${response.status})`);
    }
  }

  if (typeof data.access_token === 'string' && data.access_token.length > 0) {
    return {
      status: 'authorized',
      accessToken: data.access_token,
    };
  }

  switch (data.error) {
    case 'authorization_pending':
      return { status: 'pending' };

    case 'slow_down':
      return {
        status: 'slow_down',
        ...(typeof data.interval === 'number' && data.interval > 0
          ? { interval: data.interval }
          : {}),
      };

    case 'expired_token':
      return {
        status: 'expired',
        error: data.error_description || 'The device code expired. Please start sign-in again.',
      };

    case 'access_denied':
      return {
        status: 'denied',
        error: data.error_description || 'Authorization was cancelled by the user.',
      };

    default: {
      const message =
        data.error_description ||
        data.error ||
        response.statusText ||
        `GitHub Device Flow polling failed (${response.status})`;
      throw new Error(message);
    }
  }
}
