import { SocialError, chunks, expiresAt, form, readAll, readJson, refused, type Connector, type ConnectorFactory, type PublishOutcome } from '../connector';

/**
 * LinkedIn: posts on the person's own profile (D-226). Not yet tried against
 * the live API.
 *
 * "Share on LinkedIn" and "Sign In with LinkedIn using OpenID Connect" are
 * self-serve products: scopes `openid profile w_member_social`. Posting to a
 * company Page needs the Community Management API, which LinkedIn reviews, and
 * is left for later.
 *
 * Pictures: Images API `initializeUpload`, PUT the bytes, then a post that
 * names the image. Videos: Videos API `initializeUpload` with the size, PUT
 * each part to its own address (LinkedIn says the parts, about 4 MB each),
 * `finalizeUpload` with each part's ETag, wait until the video is AVAILABLE,
 * then the post. Versioned API: the `LinkedIn-Version` header (YYYYMM) must
 * be kept within LinkedIn's supported window (about a year).
 * https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api
 * https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/images-api
 * https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/videos-api
 */

export const LINKEDIN_VERSION = '202607';
export const LINKEDIN_SCOPES = ['openid', 'profile', 'w_member_social'];
const API = 'https://api.linkedin.com/rest';
const NAME = 'LinkedIn';

/** The hosts LinkedIn sends uploads to; the bearer token goes to no other (D-232). */
export const LINKEDIN_UPLOAD_HOSTS: ReadonlySet<string> = new Set(['www.linkedin.com', 'api.linkedin.com']);

/** Whether an upload address LinkedIn gave is on HTTPS and one of its own hosts. */
export function isLinkedInUploadUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && LINKEDIN_UPLOAD_HOSTS.has(url.hostname) && url.username === '' && url.password === '' && url.port === '';
  } catch {
    return false;
  }
}

export const linkedinConnector: ConnectorFactory = (credentials, fetcher): Connector => {
  const headers = (token: string, json = true): Record<string, string> => ({
    Authorization: `Bearer ${token}`,
    'LinkedIn-Version': LINKEDIN_VERSION,
    'X-Restli-Protocol-Version': '2.0.0',
    ...(json ? { 'Content-Type': 'application/json' } : {}),
  });

  const author = (externalId: string): string => `urn:li:person:${externalId}`;

  const createPost = async (token: string, externalId: string, media: string, caption: string): Promise<PublishOutcome> => {
    const response = await fetcher(`${API}/posts`, {
      method: 'POST',
      headers: headers(token),
      body: JSON.stringify({
        author: author(externalId),
        commentary: caption,
        visibility: 'PUBLIC',
        distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
        content: { media: { id: media } },
        lifecycleState: 'PUBLISHED',
        isReshareDisabledByAuthor: false,
      }),
    });
    if (!response.ok) throw refused(NAME, response);
    const id = response.headers.get('x-restli-id') ?? '';
    if (id === '') throw new SocialError('PLATFORM_REFUSED', 'LinkedIn did not say where the post is.');
    return { state: 'posted', postId: id, url: `https://www.linkedin.com/feed/update/${encodeURIComponent(id)}/` };
  };

  const token = async (values: Record<string, string>): Promise<{ access_token?: string; refresh_token?: string; expires_in?: number }> =>
    readJson(NAME, await fetcher('https://www.linkedin.com/oauth/v2/accessToken', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form(values),
    }));

  const toTokens = (answer: { access_token?: string; refresh_token?: string; expires_in?: number }): { accessToken: string; refreshToken?: string; expiresAt?: number } => {
    if (typeof answer.access_token !== 'string') throw new SocialError('PLATFORM_REFUSED', 'LinkedIn did not give access.');
    const at = expiresAt(answer.expires_in);
    return {
      accessToken: answer.access_token,
      ...(typeof answer.refresh_token === 'string' ? { refreshToken: answer.refresh_token } : {}),
      ...(at === undefined ? {} : { expiresAt: at }),
    };
  };

  return {
    id: 'linkedin',
    pkce: false,
    authoriseUrl: ({ state, redirectUri }) => {
      const url = new URL('https://www.linkedin.com/oauth/v2/authorization');
      url.search = form({ response_type: 'code', client_id: credentials.clientId, redirect_uri: redirectUri, state, scope: LINKEDIN_SCOPES.join(' ') }).toString();
      return url.toString();
    },
    exchangeCode: async (code, redirectUri) => toTokens(await token({
      grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: credentials.clientId, client_secret: credentials.clientSecret,
    })),
    // Refresh tokens are given to approved partners only; everyone else connects again after 60 days.
    refresh: async (tokens) => tokens.refreshToken === undefined ? null : toTokens(await token({
      grant_type: 'refresh_token', refresh_token: tokens.refreshToken, client_id: credentials.clientId, client_secret: credentials.clientSecret,
    })),
    accounts: async (tokens) => {
      const me = await readJson<{ sub?: unknown; name?: unknown }>(NAME, await fetcher('https://api.linkedin.com/v2/userinfo', { headers: { Authorization: `Bearer ${tokens.accessToken}` } }));
      if (typeof me.sub !== 'string') throw new SocialError('PLATFORM_REFUSED', 'LinkedIn did not say which profile this is.');
      return [{ externalId: me.sub, name: typeof me.name === 'string' ? me.name : 'LinkedIn profile', tokens }];
    },
    publishImage: async (account, media, input) => {
      const access = account.tokens.accessToken;
      const started = await readJson<{ value?: { uploadUrl?: string; image?: string } }>(NAME, await fetcher(`${API}/images?action=initializeUpload`, {
        method: 'POST', headers: headers(access), body: JSON.stringify({ initializeUploadRequest: { owner: author(account.externalId) } }),
      }));
      const uploadUrl = started.value?.uploadUrl;
      const image = started.value?.image;
      if (typeof uploadUrl !== 'string' || typeof image !== 'string') throw new SocialError('PLATFORM_REFUSED', 'LinkedIn did not accept the picture.');
      // The token goes only to LinkedIn itself, over HTTPS.
      if (!isLinkedInUploadUrl(uploadUrl)) throw new SocialError('PLATFORM_REFUSED', 'LinkedIn did not say where to send the picture.');
      const put = await fetcher(uploadUrl, { method: 'PUT', headers: { Authorization: `Bearer ${access}`, 'Content-Type': media.type }, body: await readAll(await media.stream()) });
      if (!put.ok) throw refused(NAME, put);
      return createPost(access, account.externalId, image, input.caption);
    },
    publishVideo: async (account, media) => {
      const access = account.tokens.accessToken;
      const started = await readJson<{ value?: { video?: string; uploadToken?: string; uploadInstructions?: { uploadUrl?: string; firstByte?: number; lastByte?: number }[] } }>(
        NAME,
        await fetcher(`${API}/videos?action=initializeUpload`, {
          method: 'POST',
          headers: headers(access),
          body: JSON.stringify({ initializeUploadRequest: { owner: author(account.externalId), fileSizeBytes: media.size, uploadCaptions: false, uploadThumbnail: false } }),
        }),
      );
      const video = started.value?.video;
      const instructions = started.value?.uploadInstructions ?? [];
      if (typeof video !== 'string' || instructions.length === 0) throw new SocialError('PLATFORM_REFUSED', 'LinkedIn did not accept the video.');
      const first = instructions[0];
      const partSize = first !== undefined && typeof first.lastByte === 'number' && typeof first.firstByte === 'number' ? first.lastByte - first.firstByte + 1 : 0;
      if (partSize <= 0) throw new SocialError('PLATFORM_REFUSED', 'LinkedIn did not say how to send the video.');
      const etags: string[] = [];
      let index = 0;
      for await (const part of chunks(await media.stream(), partSize)) {
        const target = instructions[index]?.uploadUrl;
        if (typeof target !== 'string') throw new SocialError('PLATFORM_REFUSED', 'LinkedIn did not say where to send part of the video.');
        const put = await fetcher(target, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: part });
        if (!put.ok) throw refused(NAME, put);
        etags.push(put.headers.get('etag') ?? '');
        index += 1;
      }
      const finished = await fetcher(`${API}/videos?action=finalizeUpload`, {
        method: 'POST',
        headers: headers(access),
        body: JSON.stringify({ finalizeUploadRequest: { video, uploadToken: started.value?.uploadToken ?? '', uploadedPartIds: etags } }),
      });
      if (!finished.ok) throw refused(NAME, finished);
      return { state: 'processing', ref: video };
    },
    checkPublish: async (account, ref, input) => {
      const status = await readJson<{ status?: string }>(NAME, await fetcher(`${API}/videos/${encodeURIComponent(ref)}`, { headers: headers(account.tokens.accessToken, false) }));
      if (status.status === 'AVAILABLE') return createPost(account.tokens.accessToken, account.externalId, ref, input.caption);
      if (status.status === 'PROCESSING_FAILED') throw new SocialError('PLATFORM_REFUSED', 'LinkedIn could not use the video.');
      return { state: 'processing', ref };
    },
    revoke: async (tokens) => {
      const response = await fetcher('https://www.linkedin.com/oauth/v2/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form({ client_id: credentials.clientId, client_secret: credentials.clientSecret, token: tokens.accessToken }),
      });
      if (!response.ok) throw refused(NAME, response);
      return true;
    },
  };
};
