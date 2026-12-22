import { SocialError, chunks, expiresAt, form, readJson, refused, unsupported, type Connector, type ConnectorFactory, type Tokens } from '../connector';

/**
 * YouTube (D-226). Not yet tried against the live API.
 *
 * Google's OAuth for a web server, with PKCE (S256), `access_type=offline` for
 * a refresh token. Scopes: `youtube.upload` to upload, and `youtube.readonly`
 * only to read the channel's name so the page can say which one is connected.
 * Both are "sensitive": Google verifies the app (a demo video, the privacy
 * policy) before anyone outside the test users can connect.
 *
 * Videos only, by the Data API's resumable upload: a session from
 * `videos.insert?uploadType=resumable`, then the file in pieces with
 * Content-Range (each a multiple of 256 KB; 308 means "carry on"). A square or
 * vertical video of three minutes or less becomes a Short by itself: there is
 * no separate Shorts call.
 * https://developers.google.com/youtube/v3/docs/videos/insert
 * https://developers.google.com/youtube/v3/guides/using_resumable_upload_protocol
 * https://developers.google.com/identity/protocols/oauth2/web-server
 */

export const YOUTUBE_SCOPES = ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.readonly'];
/** 8 MB: a multiple of 256 KB, as the resumable protocol needs. */
export const YOUTUBE_PIECE_BYTES = 32 * 256 * 1024;
const NAME = 'YouTube';

export const youtubeConnector: ConnectorFactory = (credentials, fetcher): Connector => {
  const token = async (values: Record<string, string>): Promise<{ access_token?: string; refresh_token?: string; expires_in?: number }> =>
    readJson(NAME, await fetcher('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form(values),
    }));

  return {
    id: 'youtube',
    pkce: true,
    authoriseUrl: ({ state, redirectUri, codeChallenge }) => {
      const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      url.search = form({
        client_id: credentials.clientId, redirect_uri: redirectUri, response_type: 'code', scope: YOUTUBE_SCOPES.join(' '),
        access_type: 'offline', prompt: 'consent', include_granted_scopes: 'false', state, code_challenge: codeChallenge, code_challenge_method: 'S256',
      }).toString();
      return url.toString();
    },
    exchangeCode: async (code, redirectUri, codeVerifier) => {
      const answer = await token({
        code, client_id: credentials.clientId, client_secret: credentials.clientSecret, redirect_uri: redirectUri, grant_type: 'authorization_code', code_verifier: codeVerifier,
      });
      if (typeof answer.access_token !== 'string') throw new SocialError('PLATFORM_REFUSED', 'YouTube did not give access.');
      const at = expiresAt(answer.expires_in);
      return {
        accessToken: answer.access_token,
        ...(typeof answer.refresh_token === 'string' ? { refreshToken: answer.refresh_token } : {}),
        ...(at === undefined ? {} : { expiresAt: at }),
      };
    },
    refresh: async (tokens) => {
      if (tokens.refreshToken === undefined) return null;
      const answer = await token({ client_id: credentials.clientId, client_secret: credentials.clientSecret, refresh_token: tokens.refreshToken, grant_type: 'refresh_token' });
      if (typeof answer.access_token !== 'string') return null;
      const at = expiresAt(answer.expires_in);
      // Google keeps the same refresh token unless it sends a new one.
      return { accessToken: answer.access_token, refreshToken: answer.refresh_token ?? tokens.refreshToken, ...(at === undefined ? {} : { expiresAt: at }) };
    },
    accounts: async (tokens) => {
      const found = await readJson<{ items?: { id?: unknown; snippet?: { title?: unknown } }[] }>(NAME, await fetcher(
        'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true', { headers: { Authorization: `Bearer ${tokens.accessToken}` } },
      ));
      const channel = found.items?.[0];
      if (channel === undefined || typeof channel.id !== 'string') throw new SocialError('NO_CHANNEL', 'This Google account has no YouTube channel yet. Make one on YouTube, then connect again.');
      return [{ externalId: channel.id, name: typeof channel.snippet?.title === 'string' ? channel.snippet.title : 'YouTube channel', tokens }];
    },
    publishImage: () => unsupported(NAME, 'pictures'),
    publishVideo: async (account, media, input) => {
      const access = account.tokens.accessToken;
      const session = await fetcher('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${access}`,
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Length': String(media.size),
          'X-Upload-Content-Type': media.type,
        },
        body: JSON.stringify({
          snippet: { title: input.title, description: input.caption, categoryId: '22' },
          status: { privacyStatus: input.privacy === 'public' ? 'public' : 'private', selfDeclaredMadeForKids: false },
        }),
      });
      if (!session.ok) throw refused(NAME, session);
      const location = session.headers.get('location');
      if (location === null || !location.startsWith('https://www.googleapis.com/')) throw new SocialError('PLATFORM_REFUSED', 'YouTube did not say where to send the video.');
      let sent = 0;
      let last: Response | null = null;
      for await (const piece of chunks(await media.stream(), YOUTUBE_PIECE_BYTES)) {
        const end = sent + piece.byteLength - 1;
        last = await fetcher(location, {
          method: 'PUT',
          headers: { Authorization: `Bearer ${access}`, 'Content-Length': String(piece.byteLength), 'Content-Range': `bytes ${String(sent)}-${String(end)}/${String(media.size)}` },
          body: piece,
        });
        sent = end + 1;
        if (last.status !== 308 && !last.ok) throw refused(NAME, last);
      }
      if (last === null || !last.ok) throw new SocialError('PLATFORM_REFUSED', 'YouTube did not receive the whole video.');
      const video = await readJson<{ id?: string }>(NAME, last);
      if (typeof video.id !== 'string') throw new SocialError('PLATFORM_REFUSED', 'YouTube did not say where the video is.');
      return { state: 'posted', postId: video.id, url: `https://www.youtube.com/watch?v=${encodeURIComponent(video.id)}` };
    },
    checkPublish: (_account, ref) => Promise.resolve({ state: 'posted', postId: ref, url: `https://www.youtube.com/watch?v=${encodeURIComponent(ref)}` }),
    revoke: async (tokens: Tokens) => {
      const response = await fetcher('https://oauth2.googleapis.com/revoke', {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form({ token: tokens.refreshToken ?? tokens.accessToken }),
      });
      if (!response.ok) throw refused(NAME, response);
      return true;
    },
  };
};
