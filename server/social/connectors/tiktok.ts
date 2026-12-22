import { BRAND } from '../../../src/brand';
import { SocialError, chunks, expiresAt, form, readJson, refused, type Connector, type ConnectorFactory, type PublishOutcome, type Tokens } from '../connector';

/**
 * TikTok, by the Content Posting API's Direct Post (D-226). Not yet tried
 * against the live API.
 *
 * Login Kit for Web: scopes `user.info.basic` and `video.publish`, with
 * `state`. TikTok's web flow uses the client secret on the server; PKCE is
 * documented for its desktop and mobile kits, so it is not sent here.
 *
 * Before each post TikTok asks that the creator's own options be read
 * (`creator_info/query`) and the post use one of their privacy levels. Until
 * TikTok audits the app, every post from it is private (SELF_ONLY), to at most
 * five people a day, whose accounts must be private. Videos go up as a file
 * (FILE_UPLOAD), in pieces of 5 to 64 MB, the last up to 128 MB; pictures can
 * only be pulled from a URL on a domain verified with TikTok, so they use our
 * signed address once the production domain is verified.
 * https://developers.tiktok.com/doc/content-posting-api-reference-direct-post
 * https://developers.tiktok.com/doc/content-posting-api-media-transfer-guide
 * https://developers.tiktok.com/doc/content-sharing-guidelines
 */

export const TIKTOK_SCOPES = ['user.info.basic', 'video.publish'];
const API = 'https://open.tiktokapis.com/v2';
const NAME = 'TikTok';
const MB = 1024 * 1024;
/** 10 MB pieces: inside TikTok's 5 to 64 MB, so the last (the rest) stays under 20 MB. */
export const TIKTOK_PIECE_BYTES = 10 * MB;

/** TikTok's rule for the pieces: under 5 MB in one; otherwise whole pieces, the remainder joined to the last. */
export function tiktokPieces(size: number): { readonly chunkSize: number; readonly count: number } {
  if (size < 5 * MB) return { chunkSize: size, count: 1 };
  return { chunkSize: TIKTOK_PIECE_BYTES, count: Math.max(1, Math.floor(size / TIKTOK_PIECE_BYTES)) };
}

type Envelope<T> = { data?: T; error?: { code?: string } };

export const tiktokConnector: ConnectorFactory = (credentials, fetcher): Connector => {
  const call = async <T>(path: string, token: string, body: unknown): Promise<T> => {
    const answer = await readJson<Envelope<T>>(NAME, await fetcher(`${API}${path}`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=UTF-8' }, body: JSON.stringify(body),
    }));
    if (answer.error?.code !== undefined && answer.error.code !== 'ok') {
      if (answer.error.code === 'unaudited_client_can_only_post_to_private_accounts') {
        throw new SocialError('TIKTOK_PRIVATE_ONLY', `Until TikTok approves ${BRAND.name}, it can only post to a private TikTok account.`);
      }
      throw new SocialError('PLATFORM_REFUSED', 'TikTok did not accept the request.');
    }
    if (answer.data === undefined) throw new SocialError('PLATFORM_REFUSED', 'TikTok sent an answer we could not read.');
    return answer.data;
  };

  const token = async (values: Record<string, string>): Promise<Tokens> => {
    const answer = await readJson<{ access_token?: string; refresh_token?: string; expires_in?: number }>(NAME, await fetcher(`${API}/oauth/token/`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form(values),
    }));
    if (typeof answer.access_token !== 'string') throw new SocialError('PLATFORM_REFUSED', 'TikTok did not give access.');
    const at = expiresAt(answer.expires_in);
    return {
      accessToken: answer.access_token,
      ...(typeof answer.refresh_token === 'string' ? { refreshToken: answer.refresh_token } : {}),
      ...(at === undefined ? {} : { expiresAt: at }),
    };
  };

  /** The creator's privacy choice: theirs if TikTok offers it, else private if offered. */
  const privacyFor = async (access: string, wanted: 'public' | 'private'): Promise<string> => {
    const info = await call<{ privacy_level_options?: string[] }>('/post/publish/creator_info/query/', access, {});
    const options = info.privacy_level_options ?? [];
    const choice = wanted === 'public' ? 'PUBLIC_TO_EVERYONE' : 'SELF_ONLY';
    if (options.includes(choice)) return choice;
    if (options.includes('SELF_ONLY')) return 'SELF_ONLY';
    throw new SocialError('PLATFORM_REFUSED', 'TikTok is not taking posts from this account right now.');
  };

  return {
    id: 'tiktok',
    pkce: false,
    authoriseUrl: ({ state, redirectUri }) => {
      const url = new URL('https://www.tiktok.com/v2/auth/authorize/');
      url.search = form({ client_key: credentials.clientId, scope: TIKTOK_SCOPES.join(','), response_type: 'code', redirect_uri: redirectUri, state }).toString();
      return url.toString();
    },
    exchangeCode: (code, redirectUri) => token({
      client_key: credentials.clientId, client_secret: credentials.clientSecret, code, grant_type: 'authorization_code', redirect_uri: redirectUri,
    }),
    refresh: async (tokens) => tokens.refreshToken === undefined ? null : token({
      client_key: credentials.clientId, client_secret: credentials.clientSecret, grant_type: 'refresh_token', refresh_token: tokens.refreshToken,
    }),
    accounts: async (tokens) => {
      const answer = await readJson<Envelope<{ user?: { open_id?: unknown; display_name?: unknown } }>>(NAME, await fetcher(
        `${API}/user/info/?fields=open_id,display_name`, { headers: { Authorization: `Bearer ${tokens.accessToken}` } },
      ));
      const user = answer.data?.user;
      if (user === undefined || typeof user.open_id !== 'string') throw new SocialError('PLATFORM_REFUSED', 'TikTok did not say which account this is.');
      return [{ externalId: user.open_id, name: typeof user.display_name === 'string' ? user.display_name : 'TikTok account', tokens }];
    },
    publishImage: async (account, media, input) => {
      const access = account.tokens.accessToken;
      const privacy = await privacyFor(access, input.privacy);
      const started = await call<{ publish_id?: string }>('/post/publish/content/init/', access, {
        post_info: { title: input.title, description: input.caption, privacy_level: privacy, disable_comment: false, auto_add_music: true },
        source_info: { source: 'PULL_FROM_URL', photo_cover_index: 0, photo_images: [media.publicUrl] },
        post_mode: 'DIRECT_POST',
        media_type: 'PHOTO',
      });
      if (typeof started.publish_id !== 'string') throw new SocialError('PLATFORM_REFUSED', 'TikTok did not accept the picture.');
      return { state: 'processing', ref: started.publish_id };
    },
    publishVideo: async (account, media, input) => {
      const access = account.tokens.accessToken;
      const privacy = await privacyFor(access, input.privacy);
      const pieces = tiktokPieces(media.size);
      const started = await call<{ publish_id?: string; upload_url?: string }>('/post/publish/video/init/', access, {
        post_info: { title: input.caption, privacy_level: privacy, disable_duet: false, disable_stitch: false, disable_comment: false },
        source_info: { source: 'FILE_UPLOAD', video_size: media.size, chunk_size: pieces.chunkSize, total_chunk_count: pieces.count },
      });
      if (typeof started.publish_id !== 'string' || typeof started.upload_url !== 'string' || !started.upload_url.startsWith('https://')) {
        throw new SocialError('PLATFORM_REFUSED', 'TikTok did not say where to send the video.');
      }
      // Whole pieces, then the remainder sent with the last one, as TikTok's rule says.
      let sent = 0;
      let index = 0;
      let carry: Uint8Array<ArrayBuffer> | null = null;
      const put = async (piece: Uint8Array<ArrayBuffer>): Promise<void> => {
        const end = sent + piece.byteLength - 1;
        const response = await fetcher(started.upload_url as string, {
          method: 'PUT',
          headers: { 'Content-Type': media.type, 'Content-Length': String(piece.byteLength), 'Content-Range': `bytes ${String(sent)}-${String(end)}/${String(media.size)}` },
          body: piece,
        });
        if (!response.ok) throw refused(NAME, response);
        sent = end + 1;
      };
      for await (const piece of chunks(await media.stream(), pieces.chunkSize)) {
        index += 1;
        if (index < pieces.count) { await put(piece); continue; }
        if (carry === null) { carry = piece; continue; }
        const joined: Uint8Array<ArrayBuffer> = new Uint8Array(carry.byteLength + piece.byteLength);
        joined.set(carry);
        joined.set(piece, carry.byteLength);
        carry = joined;
      }
      if (carry !== null) await put(carry);
      return { state: 'processing', ref: started.publish_id };
    },
    checkPublish: async (account, ref): Promise<PublishOutcome> => {
      const status = await call<{ status?: string; publicaly_available_post_id?: unknown[] }>('/post/publish/status/fetch/', account.tokens.accessToken, { publish_id: ref });
      if (status.status === 'PUBLISH_COMPLETE' || status.status === 'SEND_TO_USER_INBOX') {
        const id = status.publicaly_available_post_id?.[0];
        return { state: 'posted', postId: typeof id === 'string' || typeof id === 'number' ? String(id) : ref, url: null };
      }
      if (status.status === 'FAILED') throw new SocialError('PLATFORM_REFUSED', 'TikTok could not post it.');
      return { state: 'processing', ref };
    },
    revoke: async (tokens) => {
      const response = await fetcher(`${API}/oauth/revoke/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form({ client_key: credentials.clientId, client_secret: credentials.clientSecret, token: tokens.accessToken }),
      });
      if (!response.ok) throw refused(NAME, response);
      return true;
    },
  };
};
