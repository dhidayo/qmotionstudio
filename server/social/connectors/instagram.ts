import { SocialError, expiresAt, form, readJson, type Connector, type ConnectorFactory, type PublishOutcome } from '../connector';

/**
 * Instagram professional accounts, through the Instagram API with Instagram
 * Login (D-226). Not yet tried against the live API.
 *
 * Publishing is two steps: make a media container from a public address
 * (`image_url`, JPEG only, or `video_url` with `media_type=REELS`), wait until
 * its `status_code` is FINISHED, then `media_publish` it. Instagram fetches
 * the file from our signed address, so a PNG export is refused here and the
 * page offers JPEG for Instagram. About 100 API posts per account per 24 hours
 * (read `content_publishing_limit` for the real figure).
 *
 * Tokens: a short-lived one (one hour) is swapped for a long-lived one (60
 * days), refreshed with `ig_refresh_token` when at least a day old. Instagram
 * Login has no endpoint to withdraw access: disconnecting deletes our copy,
 * and the person removes the app in Instagram's settings.
 * https://developers.facebook.com/docs/instagram-platform/content-publishing
 * https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/business-login
 */

export const INSTAGRAM_VERSION = 'v25.0';
const GRAPH = 'https://graph.instagram.com';
export const INSTAGRAM_SCOPES = ['instagram_business_basic', 'instagram_business_content_publish'];
const NAME = 'Instagram';

export const instagramConnector: ConnectorFactory = (credentials, fetcher): Connector => {
  const bearer = (token: string): RequestInit => ({ headers: { Authorization: `Bearer ${token}` } });

  const publish = async (userId: string, token: string, container: string): Promise<PublishOutcome> => {
    const done = await readJson<{ id?: string }>(NAME, await fetcher(`${GRAPH}/${INSTAGRAM_VERSION}/${encodeURIComponent(userId)}/media_publish`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: form({ creation_id: container }),
    }));
    if (typeof done.id !== 'string') throw new SocialError('PLATFORM_REFUSED', 'Instagram did not say where the post is.');
    return { state: 'posted', postId: done.id, url: null };
  };

  const createContainer = async (userId: string, token: string, values: Record<string, string>): Promise<string> => {
    const made = await readJson<{ id?: string }>(NAME, await fetcher(`${GRAPH}/${INSTAGRAM_VERSION}/${encodeURIComponent(userId)}/media`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: form(values),
    }));
    if (typeof made.id !== 'string') throw new SocialError('PLATFORM_REFUSED', 'Instagram did not accept the file.');
    return made.id;
  };

  return {
    id: 'instagram',
    pkce: false,
    authoriseUrl: ({ state, redirectUri }) => {
      const url = new URL('https://www.instagram.com/oauth/authorize');
      url.search = form({ client_id: credentials.clientId, redirect_uri: redirectUri, response_type: 'code', scope: INSTAGRAM_SCOPES.join(','), state }).toString();
      return url.toString();
    },
    exchangeCode: async (code, redirectUri) => {
      const short = await readJson<{ access_token?: string }>(NAME, await fetcher('https://api.instagram.com/oauth/access_token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form({ client_id: credentials.clientId, client_secret: credentials.clientSecret, grant_type: 'authorization_code', redirect_uri: redirectUri, code }),
      }));
      if (typeof short.access_token !== 'string') throw new SocialError('PLATFORM_REFUSED', 'Instagram did not give access.');
      const url = new URL(`${GRAPH}/access_token`);
      url.search = form({ grant_type: 'ig_exchange_token', client_secret: credentials.clientSecret }).toString();
      const long = await readJson<{ access_token?: string; expires_in?: number }>(NAME, await fetcher(url.toString(), bearer(short.access_token)));
      if (typeof long.access_token !== 'string') throw new SocialError('PLATFORM_REFUSED', 'Instagram did not give access.');
      const at = expiresAt(long.expires_in);
      return { accessToken: long.access_token, ...(at === undefined ? {} : { expiresAt: at }) };
    },
    refresh: async (tokens) => {
      const url = new URL(`${GRAPH}/refresh_access_token`);
      url.search = form({ grant_type: 'ig_refresh_token' }).toString();
      const fresh = await readJson<{ access_token?: string; expires_in?: number }>(NAME, await fetcher(url.toString(), bearer(tokens.accessToken)));
      if (typeof fresh.access_token !== 'string') return null;
      const at = expiresAt(fresh.expires_in);
      return { accessToken: fresh.access_token, ...(at === undefined ? {} : { expiresAt: at }) };
    },
    accounts: async (tokens) => {
      const url = new URL(`${GRAPH}/${INSTAGRAM_VERSION}/me`);
      url.search = form({ fields: 'user_id,username' }).toString();
      const me = await readJson<{ user_id?: unknown; id?: unknown; username?: unknown }>(NAME, await fetcher(url.toString(), bearer(tokens.accessToken)));
      const id = typeof me.user_id === 'string' ? me.user_id : typeof me.id === 'string' ? me.id : null;
      if (id === null) throw new SocialError('PLATFORM_REFUSED', 'Instagram did not say which account this is.');
      return [{ externalId: id, name: typeof me.username === 'string' ? `@${me.username}` : 'Instagram account', tokens }];
    },
    publishImage: async (account, media, input) => {
      if (media.type !== 'image/jpeg') throw new SocialError('UNSUPPORTED', 'Instagram takes pictures as JPEG. Export a JPEG and try again.');
      const container = await createContainer(account.externalId, account.tokens.accessToken, { image_url: media.publicUrl, caption: input.caption });
      return { state: 'processing', ref: container };
    },
    publishVideo: async (account, media, input) => {
      const container = await createContainer(account.externalId, account.tokens.accessToken, {
        media_type: 'REELS', video_url: media.publicUrl, caption: input.caption, share_to_feed: 'true',
      });
      return { state: 'processing', ref: container };
    },
    checkPublish: async (account, ref) => {
      const url = new URL(`${GRAPH}/${INSTAGRAM_VERSION}/${encodeURIComponent(ref)}`);
      url.search = form({ fields: 'status_code' }).toString();
      const status = await readJson<{ status_code?: string }>(NAME, await fetcher(url.toString(), bearer(account.tokens.accessToken)));
      if (status.status_code === 'FINISHED') return publish(account.externalId, account.tokens.accessToken, ref);
      if (status.status_code === 'ERROR' || status.status_code === 'EXPIRED') throw new SocialError('PLATFORM_REFUSED', 'Instagram could not use the file.');
      return { state: 'processing', ref };
    },
    revoke: () => Promise.resolve(false),
  };
};
