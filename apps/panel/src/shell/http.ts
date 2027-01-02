import { ApiError, type PanelApi } from '../panel-context.js';

export const API = '/api/panel/';

/** Longer than anything the API does: past it, nobody is going to answer. */
const ANSWER_LIMIT_MS = 15_000;

/** What the shell gives to the screens. Without a session, it also tells the shell. */
export function createPanelApi(onSignedOut: () => void): PanelApi {
  const call = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    try {
      return (await callApi(method, path, body)) as T;
    } catch (error) {
      if (isSignedOut(error)) {
        onSignedOut();
      }
      throw error;
    }
  };
  return {
    get: (path) => call('GET', path),
    send: (method, path, body) => call(method, path, body),
  };
}

export function isSignedOut(error: unknown): boolean {
  return error instanceof ApiError && error.status === 401;
}

/** The browser hides the cookie from us, so only the API can remove it. */
export async function signOut(base = API): Promise<void> {
  try {
    await callApi('DELETE', 'session', undefined, base);
  } catch (error) {
    if (!isSignedOut(error)) {
      throw error;
    }
  }
}

/** The JSON of the answer, or null if it is empty. Anything else is an `ApiError`. */
export async function callApi(
  method: string,
  path: string,
  body?: unknown,
  base = API,
): Promise<unknown> {
  let response: Response;
  let text: string;
  try {
    response = await fetch(base + path, {
      method,
      signal: AbortSignal.timeout(ANSWER_LIMIT_MS),
      ...(body !== undefined && {
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    });
    text = await response.text();
  } catch {
    throw new ApiError(null, null);
  }
  const answer = readJson(text);
  if (!response.ok) {
    throw new ApiError(response.status, answer ?? null);
  }
  if (answer === undefined) {
    // Something in the middle answered instead of the API, such as the sign-in page of a Wi-Fi.
    throw new ApiError(null, null);
  }
  return answer;
}

/** Undefined if it is not JSON. */
function readJson(text: string): unknown {
  if (text === '') {
    return null;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}
