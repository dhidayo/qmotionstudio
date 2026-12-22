import { describe, expect, it } from 'vitest';
import { SocialError, type ConnectedIdentity, type Fetch, type MediaFile } from './connector';
import { facebookConnector } from './connectors/facebook';
import { instagramConnector } from './connectors/instagram';
import { LINKEDIN_VERSION, isLinkedInUploadUrl, linkedinConnector } from './connectors/linkedin';
import { TIKTOK_PIECE_BYTES, tiktokConnector, tiktokPieces } from './connectors/tiktok';
import { X_PIECE_BYTES, xConnector } from './connectors/x';
import { YOUTUBE_PIECE_BYTES, youtubeConnector } from './connectors/youtube';

/*
 * Each platform's connector (D-226), against a stand-in for `fetch`: the
 * addresses, methods, headers and bodies it sends, read from the official
 * documentation. No request leaves the machine; none of this has been tried
 * against the live APIs yet.
 */

type Sent = { url: string; method: string; headers: Headers; body: RequestInit['body'] };

function fake(answer: (sent: Sent, index: number) => Response): { fetch: Fetch; sent: Sent[] } {
  const sent: Sent[] = [];
  return {
    sent,
    fetch: (input, init = {}) => {
      const call = { url: input, method: init.method ?? 'GET', headers: new Headers(init.headers), body: init.body };
      sent.push(call);
      return Promise.resolve(answer(call, sent.length - 1));
    },
  };
}

const ok = (body: unknown, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json', ...headers } });

const CREDS = { clientId: 'client-id', clientSecret: 'client-secret' };
const REDIRECT = 'https://studio.example.test/api/social/callback/x';

function file(size: number, type: MediaFile['type'] = 'video/mp4'): MediaFile {
  const bytes = new Uint8Array(size).map((_, i) => i % 251);
  return { type, size, publicUrl: 'https://studio.example.test/api/social/media/abc/file?e=1&s=sig', stream: () => Promise.resolve(new Blob([bytes]).stream()) };
}

const account = (tokens = { accessToken: 'access-1' }): ConnectedIdentity => ({ externalId: 'ext-1', name: 'Test', tokens });
const input = { caption: 'Hello', title: 'A title', privacy: 'private' as const };

/** A request body that was text (JSON or a form) as its text. */
function text(body: RequestInit['body']): string {
  return typeof body === 'string' ? body : body instanceof URLSearchParams ? body.toString() : '';
}

function formOf(body: RequestInit['body']): URLSearchParams {
  return new URLSearchParams(text(body));
}

describe('Facebook Pages', () => {
  it('asks for the Page permissions, and swaps the code for a long-lived token', async () => {
    const { fetch, sent } = fake((_s, i) => ok(i === 0 ? { access_token: 'short' } : { access_token: 'long', expires_in: 5_000_000 }));
    const c = facebookConnector(CREDS, fetch);
    const url = new URL(c.authoriseUrl({ state: 'st', redirectUri: REDIRECT, codeChallenge: 'ch' }));
    expect(url.origin).toBe('https://www.facebook.com');
    expect(url.searchParams.get('scope')).toBe('pages_show_list,pages_read_engagement,pages_manage_posts');
    expect(url.searchParams.get('state')).toBe('st');
    const tokens = await c.exchangeCode('the-code', REDIRECT, 'unused');
    expect(tokens.accessToken).toBe('long');
    expect(tokens.grantToken).toBe('long');
    expect(formOf(sent[0]?.body).get('code')).toBe('the-code');
    expect(formOf(sent[1]?.body).get('grant_type')).toBe('fb_exchange_token');
  });

  it('connects each Page with its own token, and posts by the signed address', async () => {
    const { fetch, sent } = fake((s) => s.url.includes('/me/accounts')
      ? ok({ data: [{ id: 'p1', name: 'Page one', access_token: 'page-token' }, { id: 'broken' }] })
      : ok({ id: 'photo-1', post_id: 'p1_99' }));
    const c = facebookConnector(CREDS, fetch);
    const pages = await c.accounts({ accessToken: 'user', grantToken: 'user' });
    expect(pages).toEqual([{ externalId: 'p1', name: 'Page one', tokens: { accessToken: 'page-token', grantToken: 'user' } }]);
    const done = await c.publishImage({ externalId: 'p1', name: 'Page one', tokens: { accessToken: 'page-token' } }, file(10, 'image/png'), input);
    expect(done).toMatchObject({ state: 'posted', postId: 'p1_99' });
    const photo = sent[1];
    expect(photo?.url).toMatch(/^https:\/\/graph\.facebook\.com\/v\d+\.\d+\/p1\/photos$/);
    expect(formOf(photo?.body).get('url')).toContain('/api/social/media/abc/file');
    await c.publishVideo({ externalId: 'p1', name: 'Page one', tokens: { accessToken: 'page-token' } }, file(10), input);
    expect(sent[2]?.url).toMatch(/^https:\/\/graph-video\.facebook\.com\/v\d+\.\d+\/p1\/videos$/);
    expect(formOf(sent[2]?.body).get('file_url')).toContain('/file?');
  });

  it('withdraws the permission with the person’s own token', async () => {
    const { fetch, sent } = fake(() => ok({ success: true }));
    expect(await facebookConnector(CREDS, fetch).revoke({ accessToken: 'page', grantToken: 'user' })).toBe(true);
    expect(sent[0]?.method).toBe('DELETE');
    expect(sent[0]?.url).toContain('/me/permissions');
    expect(sent[0]?.headers.get('Authorization')).toBe('Bearer user');
  });
});

describe('Instagram', () => {
  it('makes a container from the address, then publishes once it is FINISHED', async () => {
    let status = 'IN_PROGRESS';
    const { fetch, sent } = fake((s) => {
      if (s.url.endsWith('/media')) return ok({ id: 'container-1' });
      if (s.url.includes('container-1')) return ok({ status_code: status });
      return ok({ id: 'media-9' });
    });
    const c = instagramConnector(CREDS, fetch);
    expect(await c.publishVideo(account(), file(10), input)).toEqual({ state: 'processing', ref: 'container-1' });
    const made = formOf(sent[0]?.body);
    expect(made.get('media_type')).toBe('REELS');
    expect(made.get('video_url')).toContain('/file?');
    expect(sent[0]?.url).toMatch(/^https:\/\/graph\.instagram\.com\/v\d+\.\d+\/ext-1\/media$/);
    expect(await c.checkPublish(account(), 'container-1', input)).toEqual({ state: 'processing', ref: 'container-1' });
    status = 'FINISHED';
    expect(await c.checkPublish(account(), 'container-1', input)).toMatchObject({ state: 'posted', postId: 'media-9' });
    expect(formOf(sent.at(-1)?.body).get('creation_id')).toBe('container-1');
  });

  it('takes pictures as JPEG only, and has no way to withdraw access', async () => {
    const c = instagramConnector(CREDS, fake(() => ok({})).fetch);
    await expect(c.publishImage(account(), file(10, 'image/png'), input)).rejects.toMatchObject({ code: 'UNSUPPORTED' });
    expect(await c.revoke({ accessToken: 'a' })).toBe(false);
  });

  it('swaps the short-lived token for a long-lived one', async () => {
    const { fetch, sent } = fake((_s, i) => ok(i === 0 ? { access_token: 'short', user_id: 1 } : { access_token: 'long', expires_in: 5_183_944 }));
    const tokens = await instagramConnector(CREDS, fetch).exchangeCode('code', REDIRECT, '');
    expect(tokens.accessToken).toBe('long');
    expect(sent[0]?.url).toBe('https://api.instagram.com/oauth/access_token');
    expect(new URL(sent[1]?.url ?? '').searchParams.get('grant_type')).toBe('ig_exchange_token');
  });
});

describe('LinkedIn', () => {
  it('asks for the self-serve scopes and reads the person from OpenID Connect', async () => {
    const { fetch } = fake(() => ok({ sub: 'abc123', name: 'Ada Example' }));
    const c = linkedinConnector(CREDS, fetch);
    const url = new URL(c.authoriseUrl({ state: 's', redirectUri: REDIRECT, codeChallenge: '' }));
    expect(url.searchParams.get('scope')).toBe('openid profile w_member_social');
    expect((await c.accounts({ accessToken: 't' }))[0]).toMatchObject({ externalId: 'abc123', name: 'Ada Example' });
  });

  it('uploads a picture and posts it as the person, with the version header', async () => {
    const { fetch, sent } = fake((s) => {
      if (s.url.includes('images?action=initializeUpload')) return ok({ value: { uploadUrl: 'https://www.linkedin.com/dms-uploads/img', image: 'urn:li:image:1' } });
      if (s.url.includes('/dms-uploads/')) return new Response(null, { status: 201 });
      return new Response(null, { status: 201, headers: { 'x-restli-id': 'urn:li:share:7' } });
    });
    const done = await linkedinConnector(CREDS, fetch).publishImage(account(), file(1000, 'image/jpeg'), input);
    expect(done).toMatchObject({ state: 'posted', postId: 'urn:li:share:7' });
    const post = sent[2];
    expect(post?.url).toBe('https://api.linkedin.com/rest/posts');
    expect(post?.headers.get('LinkedIn-Version')).toBe(LINKEDIN_VERSION);
    expect(post?.headers.get('X-Restli-Protocol-Version')).toBe('2.0.0');
    expect(JSON.parse(text(post?.body))).toMatchObject({ author: 'urn:li:person:ext-1', commentary: 'Hello', content: { media: { id: 'urn:li:image:1' } }, lifecycleState: 'PUBLISHED' });
  });

  it('sends the token with a picture only to LinkedIn itself, over HTTPS (D-232)', async () => {
    for (const uploadUrl of ['https://upload.linkedin.example.test/img', 'http://www.linkedin.com/dms-uploads/img', 'https://www.linkedin.com.example.test/img', 'https://evil@www.linkedin.com:8443/img', 'not a url']) {
      const { fetch, sent } = fake((s) => (s.url.includes('images?action=initializeUpload') ? ok({ value: { uploadUrl, image: 'urn:li:image:1' } }) : new Response(null, { status: 201 })));
      await expect(linkedinConnector(CREDS, fetch).publishImage(account(), file(1000, 'image/jpeg'), input)).rejects.toMatchObject({ code: 'PLATFORM_REFUSED' });
      expect(sent).toHaveLength(1);
    }
    expect(isLinkedInUploadUrl('https://api.linkedin.com/mediaUpload/1')).toBe(true);
  });

  it('sends a video in the parts LinkedIn names, finalises with their ETags, and posts once AVAILABLE', async () => {
    const size = 10;
    const { fetch, sent } = fake((s) => {
      if (s.url.includes('videos?action=initializeUpload')) {
        return ok({ value: { video: 'urn:li:video:5', uploadToken: 'tok', uploadInstructions: [
          { uploadUrl: 'https://upload.example.test/1', firstByte: 0, lastByte: 5 }, { uploadUrl: 'https://upload.example.test/2', firstByte: 6, lastByte: 9 },
        ] } });
      }
      if (s.url.startsWith('https://upload.')) return new Response(null, { status: 200, headers: { etag: `etag-${s.url.slice(-1)}` } });
      if (s.url.includes('finalizeUpload')) return new Response(null, { status: 200 });
      if (s.url.includes('/rest/videos/')) return ok({ status: 'AVAILABLE' });
      return new Response(null, { status: 201, headers: { 'x-restli-id': 'urn:li:share:8' } });
    });
    const c = linkedinConnector(CREDS, fetch);
    expect(await c.publishVideo(account(), file(size), input)).toEqual({ state: 'processing', ref: 'urn:li:video:5' });
    expect((sent[1]?.body as Uint8Array).byteLength).toBe(6);
    expect((sent[2]?.body as Uint8Array).byteLength).toBe(4);
    expect(JSON.parse(text(sent[3]?.body))).toEqual({ finalizeUploadRequest: { video: 'urn:li:video:5', uploadToken: 'tok', uploadedPartIds: ['etag-1', 'etag-2'] } });
    expect(await c.checkPublish(account(), 'urn:li:video:5', input)).toMatchObject({ state: 'posted', postId: 'urn:li:share:8' });
  });
});

describe('YouTube', () => {
  it('uses PKCE and offline access, and asks for the upload scope', () => {
    const url = new URL(youtubeConnector(CREDS, fake(() => ok({})).fetch).authoriseUrl({ state: 's', redirectUri: REDIRECT, codeChallenge: 'challenge' }));
    expect(url.origin).toBe('https://accounts.google.com');
    expect(url.searchParams.get('code_challenge')).toBe('challenge');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('access_type')).toBe('offline');
    expect(url.searchParams.get('scope')).toContain('https://www.googleapis.com/auth/youtube.upload');
  });

  it('sends the verifier with the code', async () => {
    const { fetch, sent } = fake(() => ok({ access_token: 'a', refresh_token: 'r', expires_in: 3600 }));
    const tokens = await youtubeConnector(CREDS, fetch).exchangeCode('code', REDIRECT, 'verifier-1');
    expect(tokens).toMatchObject({ accessToken: 'a', refreshToken: 'r' });
    expect(formOf(sent[0]?.body).get('code_verifier')).toBe('verifier-1');
  });

  it('opens a resumable session and sends the video in pieces of 256 KB multiples', async () => {
    const size = YOUTUBE_PIECE_BYTES + 100;
    const { fetch, sent } = fake((s, i) => {
      if (i === 0) return new Response(null, { status: 200, headers: { Location: 'https://www.googleapis.com/upload/youtube/v3/videos?upload_id=xyz' } });
      return s.headers.get('Content-Range')?.endsWith(`${String(size - 1)}/${String(size)}`) === true ? ok({ id: 'vid-1' }) : new Response(null, { status: 308 });
    });
    const done = await youtubeConnector(CREDS, fetch).publishVideo(account(), file(size), input);
    expect(done).toEqual({ state: 'posted', postId: 'vid-1', url: 'https://www.youtube.com/watch?v=vid-1' });
    expect(sent[0]?.url).toContain('uploadType=resumable');
    expect(sent[0]?.headers.get('X-Upload-Content-Length')).toBe(String(size));
    expect(JSON.parse(text(sent[0]?.body))).toMatchObject({ snippet: { title: 'A title', description: 'Hello' }, status: { privacyStatus: 'private' } });
    expect(sent[1]?.headers.get('Content-Range')).toBe(`bytes 0-${String(YOUTUBE_PIECE_BYTES - 1)}/${String(size)}`);
    expect(sent[2]?.headers.get('Content-Range')).toBe(`bytes ${String(YOUTUBE_PIECE_BYTES)}-${String(size - 1)}/${String(size)}`);
    expect(YOUTUBE_PIECE_BYTES % (256 * 1024)).toBe(0);
  });

  it('takes no pictures', async () => {
    await expect(youtubeConnector(CREDS, fake(() => ok({})).fetch).publishImage(account(), file(10, 'image/png'), input)).rejects.toBeInstanceOf(SocialError);
  });
});

describe('TikTok', () => {
  it('cuts a video into pieces by TikTok’s rule', () => {
    expect(tiktokPieces(1000)).toEqual({ chunkSize: 1000, count: 1 });
    expect(tiktokPieces(25 * 1024 * 1024)).toEqual({ chunkSize: TIKTOK_PIECE_BYTES, count: 2 });
    expect(tiktokPieces(TIKTOK_PIECE_BYTES * 3)).toEqual({ chunkSize: TIKTOK_PIECE_BYTES, count: 3 });
  });

  it('reads the creator’s options, posts privately unless asked, and sends the pieces with Content-Range', async () => {
    const size = 25 * 1024 * 1024;
    const { fetch, sent } = fake((s) => {
      if (s.url.endsWith('/creator_info/query/')) return ok({ data: { privacy_level_options: ['SELF_ONLY', 'FOLLOWER_OF_CREATOR'] }, error: { code: 'ok' } });
      if (s.url.endsWith('/video/init/')) return ok({ data: { publish_id: 'pub-1', upload_url: 'https://open-upload.tiktokapis.example.test/u' }, error: { code: 'ok' } });
      return new Response(null, { status: 201 });
    });
    expect(await tiktokConnector(CREDS, fetch).publishVideo(account(), file(size), { ...input, privacy: 'public' })).toEqual({ state: 'processing', ref: 'pub-1' });
    const init = JSON.parse(text(sent[1]?.body)) as { post_info: { privacy_level: string }; source_info: Record<string, unknown> };
    // Public was asked for but is not offered (an unaudited app): private.
    expect(init.post_info.privacy_level).toBe('SELF_ONLY');
    expect(init.source_info).toEqual({ source: 'FILE_UPLOAD', video_size: size, chunk_size: TIKTOK_PIECE_BYTES, total_chunk_count: 2 });
    expect(sent[2]?.headers.get('Content-Range')).toBe(`bytes 0-${String(TIKTOK_PIECE_BYTES - 1)}/${String(size)}`);
    // The remainder goes with the last piece.
    expect(sent[3]?.headers.get('Content-Range')).toBe(`bytes ${String(TIKTOK_PIECE_BYTES)}-${String(size - 1)}/${String(size)}`);
    expect(sent).toHaveLength(4);
  });

  it('says plainly when an unaudited app meets a public account', async () => {
    const { fetch } = fake(() => ok({ error: { code: 'unaudited_client_can_only_post_to_private_accounts' } }));
    await expect(tiktokConnector(CREDS, fetch).publishVideo(account(), file(10), input)).rejects.toMatchObject({ code: 'TIKTOK_PRIVATE_ONLY' });
  });

  it('asks how the post is going', async () => {
    const { fetch, sent } = fake(() => ok({ data: { status: 'PUBLISH_COMPLETE', publicaly_available_post_id: [123] }, error: { code: 'ok' } }));
    expect(await tiktokConnector(CREDS, fetch).checkPublish(account(), 'pub-1', input)).toMatchObject({ state: 'posted', postId: '123' });
    expect(JSON.parse(text(sent[0]?.body))).toEqual({ publish_id: 'pub-1' });
  });

  it('uses client_key, and revokes', async () => {
    const { fetch, sent } = fake(() => ok({}));
    const c = tiktokConnector(CREDS, fetch);
    expect(new URL(c.authoriseUrl({ state: 's', redirectUri: REDIRECT, codeChallenge: '' })).searchParams.get('client_key')).toBe('client-id');
    expect(await c.revoke({ accessToken: 'a' })).toBe(true);
    expect(sent[0]?.url).toBe('https://open.tiktokapis.com/v2/oauth/revoke/');
  });
});

describe('X', () => {
  it('uses PKCE, the posting scopes, and HTTP Basic at the token endpoint', async () => {
    const { fetch, sent } = fake(() => ok({ access_token: 'a', refresh_token: 'r', expires_in: 7200 }));
    const c = xConnector(CREDS, fetch);
    const url = new URL(c.authoriseUrl({ state: 's', redirectUri: REDIRECT, codeChallenge: 'ch' }));
    expect(url.origin).toBe('https://x.com');
    expect(url.searchParams.get('scope')).toBe('tweet.read tweet.write users.read media.write offline.access');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    await c.exchangeCode('code', REDIRECT, 'verifier-x');
    expect(sent[0]?.url).toBe('https://api.x.com/2/oauth2/token');
    expect(sent[0]?.headers.get('Authorization')).toBe(`Basic ${btoa('client-id:client-secret')}`);
    expect(formOf(sent[0]?.body).get('code_verifier')).toBe('verifier-x');
  });

  it('uploads in pieces, waits for processing, then posts with the media id', async () => {
    const size = X_PIECE_BYTES + 10;
    let state = 'in_progress';
    const { fetch, sent } = fake((s) => {
      if (s.url.endsWith('/initialize')) return ok({ data: { id: 'm1' } });
      if (s.url.endsWith('/append')) return new Response(null, { status: 204 });
      if (s.url.endsWith('/finalize')) return ok({ data: { id: 'm1', processing_info: { state: 'pending' } } });
      if (s.url.includes('command=STATUS')) return ok({ data: { processing_info: { state } } });
      return ok({ data: { id: 't1' } });
    });
    const c = xConnector(CREDS, fetch);
    expect(await c.publishVideo(account(), file(size), input)).toEqual({ state: 'processing', ref: 'm1' });
    expect(JSON.parse(text(sent[0]?.body))).toEqual({ media_type: 'video/mp4', total_bytes: size, media_category: 'tweet_video' });
    const appends = sent.filter((s) => s.url.endsWith('/append'));
    expect(appends.map((s) => (s.body as FormData).get('segment_index'))).toEqual(['0', '1']);
    expect(await c.checkPublish(account(), 'm1', input)).toEqual({ state: 'processing', ref: 'm1' });
    state = 'succeeded';
    expect(await c.checkPublish(account(), 'm1', input)).toMatchObject({ state: 'posted', postId: 't1' });
    expect(JSON.parse(text(sent.at(-1)?.body))).toEqual({ text: 'Hello', media: { media_ids: ['m1'] } });
  });

  it('refuses words longer than a post', async () => {
    await expect(xConnector(CREDS, fake(() => ok({})).fetch).publishImage(account(), file(10, 'image/png'), { ...input, caption: 'a'.repeat(281) }))
      .rejects.toMatchObject({ code: 'TOO_LONG' });
  });
});

describe('every connector', () => {
  it('never puts a token or the platform’s words in an error', async () => {
    const { fetch } = fake(() => new Response('{"error":"bad token access-1 leaked"}', { status: 400 }));
    for (const make of [facebookConnector, instagramConnector, linkedinConnector, youtubeConnector, tiktokConnector, xConnector]) {
      const error = await make(CREDS, fetch).accounts({ accessToken: 'access-1' }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(SocialError);
      expect((error as SocialError).message).not.toContain('access-1');
      expect((error as SocialError).message).not.toContain('leaked');
    }
  });

  it('asks for the account again when the platform says the token is no good', async () => {
    const { fetch } = fake(() => new Response('', { status: 401 }));
    await expect(xConnector(CREDS, fetch).accounts({ accessToken: 'a' })).rejects.toMatchObject({ code: 'RECONNECT' });
  });
});
