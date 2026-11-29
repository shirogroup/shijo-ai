const TOKEN_RE = /^[0-9a-f]{64}$/;

export type UnsubscribeIntent =
  | { action: 'honeypot' }
  | { action: 'reject' }
  | { action: 'generic' }
  | { action: 'unsubscribe'; token: string; oneClick: boolean };

/**
 * JSON body is the page button. RFC 8058 one-click is a form POST whose
 * token is the query string, because the body is List-Unsubscribe=One-Click.
 */
export function parseUnsubscribePost(input: {
  contentType: string | null;
  rawBody: string;
  queryToken: string | null;
}): UnsubscribeIntent {
  const contentType = (input.contentType ?? '').toLowerCase();
  const oneClick =
    contentType.includes('application/x-www-form-urlencoded') ||
    input.rawBody.includes('List-Unsubscribe=One-Click');
  const queryToken = normalizeToken(input.queryToken);

  if (oneClick) {
    if (queryToken && TOKEN_RE.test(queryToken)) {
      return { action: 'unsubscribe', token: queryToken, oneClick: true };
    }
    return { action: 'generic' };
  }

  let json: { token?: unknown; email?: unknown; fax?: unknown } | null = null;
  if (contentType.includes('application/json') || input.rawBody.trim().startsWith('{')) {
    try {
      json = JSON.parse(input.rawBody) as { token?: unknown; email?: unknown; fax?: unknown };
    } catch {
      json = null;
    }
  }

  if (!json) {
    if (queryToken && TOKEN_RE.test(queryToken)) {
      return { action: 'unsubscribe', token: queryToken, oneClick: false };
    }
    return { action: 'reject' };
  }

  if (typeof json.fax === 'string' && json.fax.trim() !== '') {
    return { action: 'honeypot' };
  }

  const bodyToken = normalizeToken(typeof json.token === 'string' ? json.token : '');
  const token = bodyToken || queryToken;
  if (token && TOKEN_RE.test(token)) {
    return { action: 'unsubscribe', token, oneClick: false };
  }
  if (token) return { action: 'generic' };
  return { action: 'reject' };
}

function normalizeToken(value: string | null): string {
  return (value ?? '').trim().toLowerCase();
}
