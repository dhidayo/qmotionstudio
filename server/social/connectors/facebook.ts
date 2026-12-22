import {
  SocialError, expiresAt, form, readJson, refused, type ConnectedIdentity, type Connector, type ConnectorFactory, type Tokens,
} from '../connector';

/**
 * Facebook Pages (D-226). Not yet tried against the live API.
 *
 * Facebook Login for a web app: the person chooses which of their Pages to
 * allow; each becomes a connected account with its own Page token, which does
 * not expire while the person's long-lived token is valid. Photos go to
 * `/{page-id}/photos` by `url`, videos to `/{page-id}/videos` by `file_url`:
 * Facebook fetches both from our signed, time-limited address.
 *
 * Permissions: pages_show_list, pages_read_engagement, pages_manage_posts
 * (Advanced Access, so App Review and Business Verification).
 * https://developers.facebook.com/docs/video-api/guides/publishing/
 * https://developers.facebook.com/docs/pages-api/posts
 */

export const GRAPH_VERSION = 'v25.0';
const GRAPH = `https://graph.facebook.com/${GRAPH_VERSION}`;
const GRAPH_VIDEO = `https://graph-video.facebook.com/${GRAPH_VERSION}`;
export const FACEBOOK_SCOPES = ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts'];
const NAME = 'Facebook';

export const facebookConnector: ConnectorFactory = (credentials, fetcher): Connector => {
  const post = async <T>(url: string, values: Record<string, string>): Promise<T> =>
    readJson<T>(NAME, await fetcher(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form(values) }));

  return {
    id: 'facebook',
    pkce: false,
    authoriseUrl: ({ state, redirectUri }) => {
      const url = new URL(`https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth`);
      url.search = form({ client_id: credentials.clientId, redirect_uri: redirectUri, state, response_type: 'code', scope: FACEBOOK_SCOPES.join(',') }).toString();
      return url.toString();
    },
    exchangeCode: async (code, redirectUri) => {
      const short = await post<{ access_token?: string }>(`${GRAPH}/oauth/access_token`, {
        client_id: credentials.clientId, client_secret: credentials.clientSecret, redirect_uri: redirectUri, code,
      });
      if (typeof short.access_token !== 'string') throw new SocialError('PLATFORM_REFUSED', 'Facebook did not give access.');
      // The long-lived user token (about 60 days); Page tokens taken from it do not expire.
      const long = await post<{ access_token?: string; expires_in?: number }>(`${GRAPH}/oauth/access_token`, {
        grant_type: 'fb_exchange_token', client_id: credentials.clientId, client_secret: credentials.clientSecret, fb_exchange_token: short.access_token,
      });
      if (typeof long.access_token !== 'string') throw new SocialError('PLATFORM_REFUSED', 'Facebook did not give access.');
      const at = expiresAt(long.expires_in);
      return { accessToken: long.access_token, grantToken: long.access_token, ...(at === undefined ? {} : { expiresAt: at }) };
    },
    refresh: () => Promise.resolve(null),
    accounts: async (tokens) => {
      const url = new URL(`${GRAPH}/me/accounts`);
      url.search = form({ fields: 'id,name,access_token', limit: '50' }).toString();
      const pages = await readJson<{ data?: { id?: unknown; name?: unknown; access_token?: unknown }[] }>(
        NAME, await fetcher(url.toString(), { headers: { Authorization: `Bearer ${tokens.accessToken}` } }),
      );
      const out: ConnectedIdentity[] = [];
      for (const page of pages.data ?? []) {
        if (typeof page.id !== 'string' || typeof page.name !== 'string' || typeof page.access_token !== 'string') continue;
        out.push({
          externalId: page.id,
          name: page.name,
          tokens: { accessToken: page.access_token, ...(tokens.grantToken === undefined ? {} : { grantToken: tokens.grantToken }) },
        });
      }
      return out;
    },
    publishImage: async (account, media, input) => {
      const done = await post<{ id?: string; post_id?: string }>(`${GRAPH}/${encodeURIComponent(account.externalId)}/photos`, {
        url: media.publicUrl, caption: input.caption, published: 'true', access_token: account.tokens.accessToken,
      });
      const id = done.post_id ?? done.id;
      if (typeof id !== 'string') throw new SocialError('PLATFORM_REFUSED', 'Facebook did not say where the post is.');
      return { state: 'posted', postId: id, url: `https://www.facebook.com/${id}` };
    },
    publishVideo: async (account, media, input) => {
      const done = await post<{ id?: string }>(`${GRAPH_VIDEO}/${encodeURIComponent(account.externalId)}/videos`, {
        file_url: media.publicUrl, description: input.caption, published: 'true', access_token: account.tokens.accessToken,
      });
      if (typeof done.id !== 'string') throw new SocialError('PLATFORM_REFUSED', 'Facebook did not say where the video is.');
      return { state: 'posted', postId: done.id, url: `https://www.facebook.com/${done.id}` };
    },
    checkPublish: (_account, ref) => Promise.resolve({ state: 'posted', postId: ref, url: `https://www.facebook.com/${ref}` }),
    revoke: async (tokens: Tokens) => {
      if (tokens.grantToken === undefined) return false;
      const response = await fetcher(`${GRAPH}/me/permissions`, { method: 'DELETE', headers: { Authorization: `Bearer ${tokens.grantToken}` } });
      if (!response.ok) throw refused(NAME, response);
      return true;
    },
  };
};
