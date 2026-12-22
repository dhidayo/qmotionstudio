import { SocialError, chunks, expiresAt, form, readJson, refused, type Connector, type ConnectorFactory, type PublishOutcome, type Tokens } from '../connector';

/**
 * X (D-226). Not yet tried against the live API.
 *
 * OAuth 2.0 authorisation code with PKCE (S256), as a confidential client
 * (HTTP Basic with the client id and secret at the token endpoint). Scopes:
 * `tweet.read tweet.write users.read media.write offline.access` (the last for
 * a refresh token; refresh tokens are single use, so each refresh keeps the
 * new one).
 *
 * Media by the v2 chunked upload: initialize, append each piece (4 MB here)
 * as multipart form data, finalize, then wait while `processing_info` says so;
 * then `POST /2/tweets` with the media id. Posting is paid: X sells API use
 * by the request (docs/social-posting.md).
 * https://docs.x.com/fundamentals/authentication/oauth-2-0/authorization-code
 * https://docs.x.com/x-api/media/quickstart/media-upload-chunked
 * https://docs.x.com/x-api/posts/creation-of-a-post
 */

export const X_SCOPES = ['tweet.read', 'tweet.write', 'users.read', 'media.write', 'offline.access'];
const API = 'https://api.x.com/2';
const NAME = 'X';
export const X_PIECE_BYTES = 4 * 1024 * 1024;
/** X counts every character the same here for simplicity; a longer caption is refused before posting. */
export const X_TEXT_MAX = 280;

export const xConnector: ConnectorFactory = (credentials, fetcher): Connector => {
  const basic = `Basic ${btoa(`${encodeURIComponent(credentials.clientId)}:${encodeURIComponent(credentials.clientSecret)}`)}`;

  const token = async (values: Record<string, string>): Promise<Tokens> => {
    const answer = await readJson<{ access_token?: string; refresh_token?: string; expires_in?: number }>(NAME, await fetcher(`${API}/oauth2/token`, {
      method: 'POST', headers: { Authorization: basic, 'Content-Type': 'application/x-www-form-urlencoded' }, body: form(values),
    }));
    if (typeof answer.access_token !== 'string') throw new SocialError('PLATFORM_REFUSED', 'X did not give access.');
    const at = expiresAt(answer.expires_in);
    return {
      accessToken: answer.access_token,
      ...(typeof answer.refresh_token === 'string' ? { refreshToken: answer.refresh_token } : {}),
      ...(at === undefined ? {} : { expiresAt: at }),
    };
  };

  const tweet = async (access: string, text: string, mediaId: string): Promise<PublishOutcome> => {
    const done = await readJson<{ data?: { id?: string } }>(NAME, await fetcher(`${API}/tweets`, {
      method: 'POST', headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ text, media: { media_ids: [mediaId] } }),
    }));
    const id = done.data?.id;
    if (typeof id !== 'string') throw new SocialError('PLATFORM_REFUSED', 'X did not say where the post is.');
    return { state: 'posted', postId: id, url: `https://x.com/i/web/status/${id}` };
  };

  type Processing = { state?: string; check_after_secs?: number };

  const upload = async (access: string, media: { type: string; size: number; stream: () => Promise<ReadableStream<Uint8Array>> }, category: string): Promise<{ id: string; processing: Processing | undefined }> => {
    const auth = { Authorization: `Bearer ${access}` };
    const started = await readJson<{ data?: { id?: string } }>(NAME, await fetcher(`${API}/media/upload/initialize`, {
      method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ media_type: media.type, total_bytes: media.size, media_category: category }),
    }));
    const id = started.data?.id;
    if (typeof id !== 'string') throw new SocialError('PLATFORM_REFUSED', 'X did not accept the file.');
    let index = 0;
    for await (const piece of chunks(await media.stream(), X_PIECE_BYTES)) {
      const body = new FormData();
      body.set('segment_index', String(index));
      body.set('media', new Blob([piece], { type: 'application/octet-stream' }));
      const appended = await fetcher(`${API}/media/upload/${encodeURIComponent(id)}/append`, { method: 'POST', headers: auth, body });
      if (!appended.ok) throw refused(NAME, appended);
      index += 1;
    }
    const finished = await readJson<{ data?: { processing_info?: Processing } }>(NAME, await fetcher(`${API}/media/upload/${encodeURIComponent(id)}/finalize`, { method: 'POST', headers: auth }));
    return { id, processing: finished.data?.processing_info };
  };

  const publish = async (access: string, media: { type: string; size: number; stream: () => Promise<ReadableStream<Uint8Array>> }, caption: string, category: string): Promise<PublishOutcome> => {
    if (caption.length > X_TEXT_MAX) throw new SocialError('TOO_LONG', `X takes up to ${String(X_TEXT_MAX)} characters. Shorten the words and try again.`);
    const { id, processing } = await upload(access, media, category);
    if (processing === undefined || processing.state === 'succeeded') return tweet(access, caption, id);
    if (processing.state === 'failed') throw new SocialError('PLATFORM_REFUSED', 'X could not use the file.');
    return { state: 'processing', ref: id };
  };

  return {
    id: 'x',
    pkce: true,
    authoriseUrl: ({ state, redirectUri, codeChallenge }) => {
      const url = new URL('https://x.com/i/oauth2/authorize');
      url.search = form({
        response_type: 'code', client_id: credentials.clientId, redirect_uri: redirectUri, scope: X_SCOPES.join(' '), state,
        code_challenge: codeChallenge, code_challenge_method: 'S256',
      }).toString();
      return url.toString();
    },
    exchangeCode: (code, redirectUri, codeVerifier) => token({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: codeVerifier, client_id: credentials.clientId }),
    refresh: async (tokens) => tokens.refreshToken === undefined ? null : token({ grant_type: 'refresh_token', refresh_token: tokens.refreshToken, client_id: credentials.clientId }),
    accounts: async (tokens) => {
      const me = await readJson<{ data?: { id?: unknown; username?: unknown } }>(NAME, await fetcher(`${API}/users/me`, { headers: { Authorization: `Bearer ${tokens.accessToken}` } }));
      if (typeof me.data?.id !== 'string') throw new SocialError('PLATFORM_REFUSED', 'X did not say which account this is.');
      return [{ externalId: me.data.id, name: typeof me.data.username === 'string' ? `@${me.data.username}` : 'X account', tokens }];
    },
    publishImage: (account, media, input) => publish(account.tokens.accessToken, media, input.caption, 'tweet_image'),
    publishVideo: (account, media, input) => publish(account.tokens.accessToken, media, input.caption, 'tweet_video'),
    checkPublish: async (account, ref, input) => {
      const url = new URL(`${API}/media/upload`);
      url.search = form({ command: 'STATUS', media_id: ref }).toString();
      const status = await readJson<{ data?: { processing_info?: Processing } }>(NAME, await fetcher(url.toString(), { headers: { Authorization: `Bearer ${account.tokens.accessToken}` } }));
      const state = status.data?.processing_info?.state;
      if (state === undefined || state === 'succeeded') return tweet(account.tokens.accessToken, input.caption, ref);
      if (state === 'failed') throw new SocialError('PLATFORM_REFUSED', 'X could not use the file.');
      return { state: 'processing', ref };
    },
    revoke: async (tokens) => {
      const response = await fetcher(`${API}/oauth2/revoke`, {
        method: 'POST',
        headers: { Authorization: basic, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form({ token: tokens.refreshToken ?? tokens.accessToken, token_type_hint: tokens.refreshToken === undefined ? 'access_token' : 'refresh_token' }),
      });
      if (!response.ok) throw refused(NAME, response);
      return true;
    },
  };
};
