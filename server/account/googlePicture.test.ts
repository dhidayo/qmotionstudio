import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AVATAR_MAX_BYTES } from '../../src/account/profileRules';
import { authOptions, copyGooglePictureLater } from '../auth';
import { applyMigrations, memoryD1 } from '../test/d1';
import { testConfig, testDeps } from '../test/fixtures';
import { memoryR2 } from '../test/r2';
import {
  GOOGLE_PICTURE_HOSTS, fetchGooglePicture, googlePictureUrl, importGooglePicture, pictureFromIdToken, sizedPictureUrl, type PictureFetch,
} from './googlePicture';
import { storeAvatar } from './routes';

/*
 * The Google account picture, copied once (D-212): the address and host
 * checks, the type and size checks, redirects and the time limit, never
 * overwriting a picture the person chose, and only after a Google sign-in.
 * Nothing here reaches the network: every fetch is a stand-in.
 */

const PICTURE = 'https://lh3.googleusercontent.com/a/ACg8ocExample=s96-c';

function jpeg(size = 64): Uint8Array {
  const bytes = new Uint8Array(size);
  bytes.set([0xff, 0xd8, 0xff, 0xe0]);
  return bytes;
}

function idToken(claims: Record<string, unknown>): string {
  const part = (value: unknown): string => btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${part({ alg: 'RS256' })}.${part(claims)}.signature`;
}

type Seen = { url: string; init: RequestInit }[];

function fakeFetch(answer: (url: string) => Response | Promise<Response>): PictureFetch & { seen: Seen } {
  const seen: Seen = [];
  const fetcher = (url: string, init: RequestInit): Promise<Response> => { seen.push({ url, init }); return Promise.resolve(answer(url)); };
  return Object.assign(fetcher, { seen });
}

const image = (bytes: Uint8Array, type = 'image/jpeg', extra: Record<string, string> = {}): Response =>
  new Response(new Uint8Array(bytes), { status: 200, headers: { 'Content-Type': type, ...extra } });

function setUp(user: { image?: string | null; google?: boolean } = {}) {
  const db = memoryD1();
  applyMigrations(db);
  const bucket = memoryR2();
  const now = Date.now();
  db.sqlite.prepare('INSERT INTO "user" (id, name, email, emailVerified, image, createdAt, updatedAt) VALUES (?, ?, ?, 1, ?, ?, ?)')
    .run('u1', 'Ada', 'ada@example.test', user.image === undefined ? PICTURE : user.image, new Date(now).toISOString(), new Date(now).toISOString());
  if (user.google !== false) {
    db.sqlite.prepare('INSERT INTO account (id, accountId, providerId, userId, idToken, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run('a1', 'google-1', 'google', 'u1', idToken({ sub: 'google-1', picture: PICTURE }), new Date(now).toISOString(), new Date(now).toISOString());
  }
  const row = () => db.sqlite.prepare('SELECT u.image AS image, s.source AS source FROM "user" u LEFT JOIN avatar_source s ON s.user_id = u.id WHERE u.id = ?')
    .get('u1') as { image: string | null; source: string | null };
  return { db, bucket, now, row };
}

describe('the Google picture address (D-212)', () => {
  it('is HTTPS on Google’s profile-photo host only', () => {
    expect(GOOGLE_PICTURE_HOSTS).toEqual(['lh3.googleusercontent.com']);
    expect(googlePictureUrl(PICTURE)?.hostname).toBe('lh3.googleusercontent.com');
    expect(googlePictureUrl('https://LH3.googleusercontent.com/a/x')?.hostname).toBe('lh3.googleusercontent.com');
    for (const refused of [
      'http://lh3.googleusercontent.com/a/x',
      'https://lh3.googleusercontent.com.evil.example.test/a/x',
      'https://evil.example.test/lh3.googleusercontent.com/a/x',
      'https://lh3.googleusercontent.com:8443/a/x',
      'https://user:pass@lh3.googleusercontent.com/a/x',
      'https://evil.example.test@lh3.googleusercontent.com/a/x',
      'https://lh3.googleusercontent.com./a/x',
      'https://x.lh3.googleusercontent.com/a/x',
      'https://googleusercontent.com/a/x',
      'https://storage.googleapis.com/a/x',
      'https://127.0.0.1/a/x',
      'https://[::1]/a/x',
      'file:///etc/passwd',
      'data:image/png;base64,AAAA',
      '/api/account/avatar/u1/x.png',
      '',
      'not a url',
      `https://lh3.googleusercontent.com/${'a'.repeat(2100)}`,
      null,
      42,
    ]) {
      expect(googlePictureUrl(refused), String(refused)).toBeNull();
    }
  });

  it('asks for the avatar’s size', () => {
    expect(sizedPictureUrl(new URL(PICTURE)).toString()).toBe('https://lh3.googleusercontent.com/a/ACg8ocExample=s256-c');
    expect(sizedPictureUrl(new URL('https://lh3.googleusercontent.com/a/plain')).toString()).toBe('https://lh3.googleusercontent.com/a/plain');
  });

  it('is read from the ID token’s picture claim', () => {
    expect(pictureFromIdToken(idToken({ picture: PICTURE }))).toBe(PICTURE);
    expect(pictureFromIdToken(idToken({ sub: '1' }))).toBeNull();
    expect(pictureFromIdToken('not-a-token')).toBeNull();
    expect(pictureFromIdToken('a.%%%.c')).toBeNull();
    expect(pictureFromIdToken(null)).toBeNull();
  });
});

describe('fetching the Google picture (D-212)', () => {
  it('takes a JPEG, PNG or WebP that is what it says, without following redirects itself', async () => {
    const fetcher = fakeFetch(() => image(jpeg()));
    const result = await fetchGooglePicture(fetcher, PICTURE);
    expect(result.ok).toBe(true);
    expect(fetcher.seen).toHaveLength(1);
    expect(fetcher.seen[0]?.init.redirect).toBe('manual');
    expect(fetcher.seen[0]?.init.signal).toBeInstanceOf(AbortSignal);
  });

  it('never fetches an address on another host', async () => {
    const fetcher = fakeFetch(() => image(jpeg()));
    expect(await fetchGooglePicture(fetcher, 'https://evil.example.test/a.jpg')).toEqual({ ok: false, reason: 'address' });
    expect(await fetchGooglePicture(fetcher, 'http://lh3.googleusercontent.com/a.jpg')).toEqual({ ok: false, reason: 'address' });
    expect(fetcher.seen).toHaveLength(0);
  });

  it('refuses any other content type, and bytes that are not the type they claim', async () => {
    for (const type of ['text/html', 'image/svg+xml', 'image/gif', 'application/octet-stream', '']) {
      expect(await fetchGooglePicture(fakeFetch(() => image(jpeg(), type)), PICTURE), type).toEqual({ ok: false, reason: 'type' });
    }
    expect(await fetchGooglePicture(fakeFetch(() => image(jpeg(), 'image/png')), PICTURE)).toEqual({ ok: false, reason: 'not-an-image' });
    expect(await fetchGooglePicture(fakeFetch(() => image(new TextEncoder().encode('<svg/>'), 'image/jpeg')), PICTURE)).toEqual({ ok: false, reason: 'not-an-image' });
  });

  it('refuses a picture over the upload’s size limit, whether or not it says so first', async () => {
    const big = jpeg(AVATAR_MAX_BYTES + 1);
    expect(await fetchGooglePicture(fakeFetch(() => image(big)), PICTURE)).toEqual({ ok: false, reason: 'size' });
    const declared = fakeFetch(() => image(jpeg(), 'image/jpeg', { 'Content-Length': String(AVATAR_MAX_BYTES + 1) }));
    expect(await fetchGooglePicture(declared, PICTURE)).toEqual({ ok: false, reason: 'size' });
    expect((await fetchGooglePicture(fakeFetch(() => image(jpeg(AVATAR_MAX_BYTES))), PICTURE)).ok).toBe(true);
  });

  it('follows a redirect only to the same host, and only a few', async () => {
    const away = fakeFetch(() => new Response(null, { status: 302, headers: { Location: 'https://evil.example.test/a.jpg' } }));
    expect(await fetchGooglePicture(away, PICTURE)).toEqual({ ok: false, reason: 'redirect' });
    expect(away.seen).toHaveLength(1);
    const insecure = fakeFetch(() => new Response(null, { status: 301, headers: { Location: 'http://lh3.googleusercontent.com/a/x' } }));
    expect(await fetchGooglePicture(insecure, PICTURE)).toEqual({ ok: false, reason: 'redirect' });
    const nowhere = fakeFetch(() => new Response(null, { status: 302 }));
    expect(await fetchGooglePicture(nowhere, PICTURE)).toEqual({ ok: false, reason: 'redirect' });
    const same = fakeFetch((url) => url.endsWith('/b') ? image(jpeg()) : new Response(null, { status: 302, headers: { Location: '/b' } }));
    expect((await fetchGooglePicture(same, PICTURE)).ok).toBe(true);
    expect(same.seen.map((s) => s.url)).toEqual(['https://lh3.googleusercontent.com/a/ACg8ocExample=s256-c', 'https://lh3.googleusercontent.com/b']);
    const loop = fakeFetch(() => new Response(null, { status: 302, headers: { Location: '/again' } }));
    expect(await fetchGooglePicture(loop, PICTURE)).toEqual({ ok: false, reason: 'redirect' });
    expect(loop.seen).toHaveLength(3);
  });

  it('refuses an answer that is not 200, and gives up after the time limit', async () => {
    expect(await fetchGooglePicture(fakeFetch(() => new Response('gone', { status: 404 })), PICTURE)).toEqual({ ok: false, reason: 'status' });
    const slow: PictureFetch = (_url, init) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => { reject(new DOMException('aborted', 'AbortError')); });
    });
    expect(await fetchGooglePicture(slow, PICTURE, 20)).toEqual({ ok: false, reason: 'network' });
    expect(await fetchGooglePicture(() => Promise.reject(new TypeError('offline')), PICTURE)).toEqual({ ok: false, reason: 'network' });
  });
});

describe('copying the Google picture (D-212)', () => {
  it('keeps it in R2 under the account’s own folder, as its picture from Google', async () => {
    const { db, bucket, now, row } = setUp();
    const fetcher = fakeFetch(() => image(jpeg()));
    expect(await importGooglePicture({ db, bucket, fetch: fetcher, now }, 'u1')).toBe('imported');
    const after = row();
    expect(after.source).toBe('google');
    expect(after.image).toMatch(/^\/api\/account\/avatar\/u1\/[0-9a-f]{32}\.jpg$/);
    expect([...bucket.objects.keys()]).toEqual([`avatars/u1/${after.image?.split('/').pop() ?? ''}`]);
    expect(bucket.objects.values().next().value?.type).toBe('image/jpeg');
    const audit = db.sqlite.prepare("SELECT detail FROM audit_log WHERE action = 'account.avatar.imported'").get() as { detail: string };
    expect(audit.detail).not.toContain('example.test');
    expect(audit.detail).not.toContain('googleusercontent');
  });

  it('happens once: never again, even after a picture is removed or uploaded', async () => {
    const { db, bucket, now, row } = setUp();
    const fetcher = fakeFetch(() => image(jpeg()));
    expect(await importGooglePicture({ db, bucket, fetch: fetcher, now }, 'u1')).toBe('imported');
    expect(await importGooglePicture({ db, bucket, fetch: fetcher, now }, 'u1')).toBe('chosen');
    expect(fetcher.seen).toHaveLength(1);
    expect(row().source).toBe('google');
  });

  it('never replaces a picture the person uploaded', async () => {
    const { db, bucket, now, row } = setUp();
    const mine = await storeAvatar(db, bucket, 'u1', jpeg(), 'image/jpeg', now, 'upload');
    const fetcher = fakeFetch(() => image(jpeg()));
    expect(await importGooglePicture({ db, bucket, fetch: fetcher, now }, 'u1')).toBe('chosen');
    expect(fetcher.seen).toHaveLength(0);
    expect(row()).toEqual({ image: mine?.image, source: 'upload' });
    // Even a picture of ours with no choice recorded (as before D-212) is left alone.
    db.sqlite.prepare('DELETE FROM avatar_source').run();
    expect(await importGooglePicture({ db, bucket, fetch: fetcher, now }, 'u1')).toBe('has-picture');
    expect(fetcher.seen).toHaveLength(0);
  });

  it('never brings back a picture the person removed', async () => {
    const { db, bucket, now, row } = setUp({ image: null });
    db.sqlite.prepare("INSERT INTO avatar_source (user_id, source, updated_at) VALUES ('u1', 'removed', ?)").run(now);
    const fetcher = fakeFetch(() => image(jpeg()));
    expect(await importGooglePicture({ db, bucket, fetch: fetcher, now }, 'u1')).toBe('chosen');
    expect(fetcher.seen).toHaveLength(0);
    expect(row()).toEqual({ image: null, source: 'removed' });
    expect(bucket.objects.size).toBe(0);
  });

  it('loses to an upload made while it was fetching, and leaves nothing behind', async () => {
    const { db, bucket, now, row } = setUp();
    let mine: string | undefined;
    const fetcher = fakeFetch(async () => {
      mine = (await storeAvatar(db, bucket, 'u1', jpeg(), 'image/jpeg', now, 'upload'))?.image;
      return image(jpeg());
    });
    expect(await importGooglePicture({ db, bucket, fetch: fetcher, now }, 'u1')).toBe('chosen');
    expect(row()).toEqual({ image: mine, source: 'upload' });
    expect(bucket.objects.size).toBe(1);
  });

  it('keeps nothing when the picture is refused, so a later sign-in may try again', async () => {
    const { db, bucket, now, row } = setUp();
    expect(await importGooglePicture({ db, bucket, fetch: fakeFetch(() => image(jpeg(), 'text/html')), now }, 'u1')).toBe('type');
    expect(row()).toEqual({ image: PICTURE, source: null });
    expect(bucket.objects.size).toBe(0);
  });

  it('uses the picture Google left in the account when the ID token has none', async () => {
    const { db, bucket, now } = setUp({ google: false });
    const fetcher = fakeFetch(() => image(jpeg()));
    expect(await importGooglePicture({ db, bucket, fetch: fetcher, now }, 'u1')).toBe('imported');
    expect(fetcher.seen[0]?.url).toBe('https://lh3.googleusercontent.com/a/ACg8ocExample=s256-c');
  });
});

describe('the sign-in hook (D-212)', () => {
  function hookDeps() {
    const { db, bucket, row } = setUp();
    const fetcher = fakeFetch(() => image(jpeg()));
    const lines: string[] = [];
    const deps = { ...testDeps(db), media: bucket, fetch: fetcher, log: (line: string) => { lines.push(line); } };
    return { deps, fetcher, row, lines };
  }

  it('copies the picture after a Google sign-in only', async () => {
    for (const path of ['/sign-in/email-otp', '/passkey/verify-authentication', '/admin-recovery/sign-in', undefined]) {
      const { deps, fetcher } = hookDeps();
      copyGooglePictureLater(deps, 'u1', path);
      await deps.settle();
      expect(fetcher.seen, String(path)).toHaveLength(0);
    }
    const { deps, fetcher, row } = hookDeps();
    copyGooglePictureLater(deps, 'u1', '/callback/google');
    await deps.settle();
    expect(fetcher.seen).toHaveLength(1);
    expect(row().source).toBe('google');
  });

  it('runs from the session hook in the background, and logs a failure without the address', async () => {
    const { deps, fetcher, row } = hookDeps();
    const after = authOptions(testConfig(), deps).databaseHooks.session.create.after as unknown as
      (session: { userId: string }, context: { path: string } | null) => Promise<void>;
    await after({ userId: 'u1' }, { path: '/sign-in/email-otp' });
    await deps.settle();
    expect(fetcher.seen).toHaveLength(0);
    await after({ userId: 'u1' }, { path: '/callback/google' });
    expect(row().source).toBeNull();
    await deps.settle();
    expect(row().source).toBe('google');

    const failing = hookDeps();
    const broken = Object.assign(() => Promise.reject(new TypeError('offline')), { seen: [] });
    copyGooglePictureLater({ ...failing.deps, fetch: broken }, 'u1', '/callback/google');
    await failing.deps.settle();
    expect(failing.lines).toEqual(['Could not copy a Google picture: network']);
    expect(failing.lines.join(' ')).not.toMatch(/example\.test|googleusercontent/);
  });
});

describe('the migration (D-212)', () => {
  it('marks pictures already uploaded, and Google accounts whose picture was removed, as chosen', () => {
    const db = memoryD1();
    applyMigrations(db);
    const at = new Date().toISOString();
    const add = db.sqlite.prepare('INSERT INTO "user" (id, name, email, emailVerified, image, createdAt, updatedAt) VALUES (?, ?, ?, 1, ?, ?, ?)');
    add.run('up', 'A', 'up@example.test', '/api/account/avatar/up/0123456789abcdef0123456789abcdef.webp', at, at);
    add.run('gone', 'B', 'gone@example.test', null, at, at);
    add.run('fresh', 'C', 'fresh@example.test', PICTURE, at, at);
    add.run('code', 'D', 'code@example.test', null, at, at);
    add.run('removed', 'E', 'removed@example.test', null, at, at);
    db.sqlite.prepare("INSERT INTO account (id, accountId, providerId, userId, createdAt, updatedAt) VALUES ('a', 'g', 'google', 'gone', ?, ?)").run(at, at);
    db.sqlite.prepare("INSERT INTO audit_log (id, at, action, target_type, target_id) VALUES ('x', 1, 'account.avatar.removed', 'user', 'removed')").run();
    // Run again, as on a database that has the table already: it must be safe twice.
    applyMigrationFile(db);
    applyMigrationFile(db);
    const rows = db.sqlite.prepare('SELECT user_id, source FROM avatar_source ORDER BY user_id').all();
    expect(rows).toEqual([
      { user_id: 'gone', source: 'removed' },
      { user_id: 'removed', source: 'removed' },
      { user_id: 'up', source: 'upload' },
    ]);
  });
});

function applyMigrationFile(db: ReturnType<typeof memoryD1>): void {
  db.sqlite.exec(readFileSync(new URL('../migrations/0910_avatar_source.sql', import.meta.url), 'utf8'));
}
