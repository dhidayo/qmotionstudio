import type { Aspect } from '@/core/types';
import { CAPTION_LIMITS, captionLength } from '@/export/sizes';

/**
 * Where a finished picture or video can be posted (D-225), and how.
 *
 * Part one shares from the person's own device, with no accounts or keys:
 * the device's own share menu where the browser offers one with files, and
 * otherwise these honest steps — the file is saved, the caption copied, and
 * the platform's own website opened where it has somewhere to post from.
 *
 * Every web address below is one the platform documents, with only the
 * parameters it documents, and never anything that tracks: no UTM or other
 * campaign tags, and every link opens with `noopener noreferrer`.
 *
 *   X          `https://x.com/intent/tweet?text=` — X's Post web intent,
 *              https://docs.x.com/x-for-websites/post-button/guides/web-intent
 *   WhatsApp   `https://wa.me/?text=` — "Click to chat"; with no number it
 *              asks which chat, https://faq.whatsapp.com/5913398998672934/
 *   Email      `mailto:?subject=&body=` — RFC 6068.
 *   LinkedIn and Facebook take only a web address to share, not a file or
 *              words (LinkedIn's share-offsite `url`, Facebook's sharer `u`),
 *              so their sites are opened and the person posts from there.
 *   Instagram and TikTok post from their phone apps; both also post from a
 *              computer, from instagram.com's Create and tiktok.com/upload.
 */

export type ShareTargetId = 'instagram' | 'tiktok' | 'x' | 'linkedin' | 'facebook' | 'whatsapp' | 'email';

/** What a target's link is given: the caption with its hashtags, and the design's name. */
export type ShareText = { readonly text: string; readonly title: string };

/**
 * How the target is reached from a browser.
 *  - `composer`: a page that opens ready to post, with the caption already in it.
 *  - `site`: the platform's own site, where the person starts a post and pastes the caption.
 *  - `app`: posted from the phone app; `web` is where a computer can post, if anywhere.
 */
export type ShareRoute =
  | { readonly kind: 'composer'; readonly link: (share: ShareText) => string; readonly opens: string }
  | { readonly kind: 'site'; readonly url: string; readonly opens: string }
  | { readonly kind: 'app'; readonly web: string | null; readonly opens: string };

export interface ShareTarget {
  readonly id: ShareTargetId;
  /** As the platform writes its own name. */
  readonly name: string;
  /** The longest caption it takes, or null where no post is likely to reach it. */
  readonly captionLimit: number | null;
  /** Counts the caption as this platform counts it. */
  readonly count: (text: string) => number;
  /**
   * The export shapes that suit it, best first, from `FRAME_SIZES`; empty
   * where any shape is fine. No new sizes: these are the shapes Export makes.
   */
  readonly shapes: readonly Aspect[];
  readonly route: ShareRoute;
  /**
   * The steps after the file is saved and the caption copied, in plain words:
   * those for a phone, and those for a computer where they differ.
   */
  readonly steps: readonly string[];
  readonly computerSteps?: readonly string[];
}

/** The device the steps are for: a touch screen is a phone; anything else, a computer. */
export type ShareDevice = 'phone' | 'computer';

/** Only the steps for the device in use (D-225): a phone is never told about a website, nor a computer about an app. */
export function stepsFor(target: ShareTarget, device: ShareDevice): readonly string[] {
  return device === 'computer' ? target.computerSteps ?? target.steps : target.steps;
}

// ── Counting ────────────────────────────────────────────────────────────────

const URL_PATTERN = /https?:\/\/\S+/giu;
const PICTOGRAPH = /\p{Extended_Pictographic}/u;
/** The ranges X counts as one; every other character counts as two (twitter-text, configuration v3). */
const X_LIGHT: readonly (readonly [number, number])[] = [[0, 4351], [8192, 8205], [8208, 8223], [8242, 8247]];
/** X counts every web address as 23, however long, since it shortens them all. */
const X_URL_WEIGHT = 23;

/**
 * A caption as X counts it towards 280 (https://help.x.com/en/using-x/counting-characters):
 * Latin letters, digits and common punctuation count one, emoji and Chinese,
 * Japanese and Korean characters two, and every web address 23.
 */
export function xLength(text: string): number {
  let weight = 0;
  const rest = text.replace(URL_PATTERN, () => { weight += X_URL_WEIGHT; return ''; });
  const graphemes = typeof Intl.Segmenter === 'function'
    ? Array.from(new Intl.Segmenter('en-GB', { granularity: 'grapheme' }).segment(rest), (s) => s.segment)
    : Array.from(rest);
  for (const grapheme of graphemes) {
    if (PICTOGRAPH.test(grapheme)) { weight += 2; continue; }
    const code = grapheme.codePointAt(0) ?? 0;
    weight += X_LIGHT.some(([from, to]) => code >= from && code <= to) ? 1 : 2;
  }
  return weight;
}

// ── Links ───────────────────────────────────────────────────────────────────

/** X's Post web intent with the words filled in; the person attaches the file there. */
export function xPostLink({ text }: ShareText): string {
  return `https://x.com/intent/tweet?text=${encodeURIComponent(text)}`;
}

/** WhatsApp's click to chat, with no number: it asks which chat the words go to. */
export function whatsAppLink({ text }: ShareText): string {
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

/** A new email with the design's name as its subject and the caption as its body (RFC 6068). */
export function emailLink({ text, title }: ShareText): string {
  const fields = [
    ...(title.trim() === '' ? [] : [`subject=${encodeURIComponent(title.trim())}`]),
    ...(text.trim() === '' ? [] : [`body=${encodeURIComponent(text)}`]),
  ];
  return `mailto:${fields.length > 0 ? `?${fields.join('&')}` : ''}`;
}

/** Where the target opens, or null where it has nowhere to post from a browser. */
export function targetLink(target: ShareTarget, share: ShareText): string | null {
  switch (target.route.kind) {
    case 'composer': return target.route.link(share);
    case 'site': return target.route.url;
    case 'app': return target.route.web;
  }
}

// ── The targets ─────────────────────────────────────────────────────────────

/*
 * Caption limits, each from the platform's own word (the numbers themselves
 * are kept in `CAPTION_LIMITS`, which Export's caption box reads too):
 *   X 280 — https://help.x.com/en/using-x/counting-characters, counted as `xLength`.
 *   Instagram 2,200 — Meta's Instagram content publishing reference, `caption`:
 *     "Maximum 2200 characters, 30 hashtags, and 20 @ tags."
 *   TikTok 2,200 — TikTok's Content Posting API, `title`. The app's own box
 *     now takes up to 4,000, but 2,200 fits everywhere TikTok posts from.
 *   LinkedIn 3,000 — https://www.linkedin.com/help/linkedin/answer/86780.
 *   Facebook, WhatsApp and email set no limit a caption is likely to reach.
 */
export const SHARE_TARGETS: readonly ShareTarget[] = [
  {
    id: 'instagram',
    name: 'Instagram',
    captionLimit: CAPTION_LIMITS.Instagram,
    count: captionLength,
    shapes: ['4:5', '1:1', '9:16'],
    route: { kind: 'app', web: 'https://www.instagram.com/', opens: 'Open Instagram' },
    steps: ['Open Instagram, tap + and choose the file.', 'Paste the caption and share.'],
    computerSteps: ['On Instagram’s website, choose Create, then the file.', 'Paste the caption and share.'],
  },
  {
    id: 'tiktok',
    name: 'TikTok',
    captionLimit: CAPTION_LIMITS.TikTok,
    count: captionLength,
    shapes: ['9:16'],
    route: { kind: 'app', web: 'https://www.tiktok.com/upload', opens: 'Open TikTok’s upload page' },
    steps: ['Open TikTok, tap + and choose Upload, then the file.', 'Paste the caption and post.'],
    computerSteps: ['On TikTok’s upload page, choose the file.', 'Paste the caption and post.'],
  },
  {
    id: 'x',
    name: 'X',
    captionLimit: CAPTION_LIMITS.X,
    count: xLength,
    shapes: ['16:9', '1:1'],
    route: { kind: 'composer', link: xPostLink, opens: 'Open X with your caption' },
    steps: [
      'X opens a new post with your caption already in it.',
      'Add the file with the picture button, then post.',
    ],
  },
  {
    id: 'linkedin',
    name: 'LinkedIn',
    captionLimit: CAPTION_LIMITS.LinkedIn,
    count: captionLength,
    shapes: ['1:1', '4:5', '16:9'],
    route: { kind: 'site', url: 'https://www.linkedin.com/feed/', opens: 'Open LinkedIn' },
    steps: [
      'On LinkedIn, choose Start a post.',
      'Add the file with the picture or video button.',
      'Paste the caption and post.',
    ],
  },
  {
    id: 'facebook',
    name: 'Facebook',
    captionLimit: null,
    count: captionLength,
    shapes: ['4:5', '1:1'],
    route: { kind: 'site', url: 'https://www.facebook.com/', opens: 'Open Facebook' },
    steps: [
      'On Facebook, choose Photo/video where it asks what’s on your mind.',
      'Choose the file, paste the caption and post.',
    ],
  },
  {
    id: 'whatsapp',
    name: 'WhatsApp',
    captionLimit: null,
    count: captionLength,
    shapes: [],
    route: { kind: 'composer', link: whatsAppLink, opens: 'Open WhatsApp with your caption' },
    steps: [
      'WhatsApp asks which chat to send your caption to.',
      'In that chat, attach the file and send.',
    ],
  },
  {
    id: 'email',
    name: 'Email',
    captionLimit: null,
    count: captionLength,
    shapes: [],
    route: { kind: 'composer', link: emailLink, opens: 'Write an email' },
    steps: [
      'Your email program opens a new email with your caption in it.',
      'Attach the file, add who it is for, and send.',
    ],
  },
];

export function shareTarget(id: ShareTargetId): ShareTarget {
  const found = SHARE_TARGETS.find((target) => target.id === id);
  if (found === undefined) throw new Error(`No share target ${id}.`);
  return found;
}

export const isShareTargetId = (value: unknown): value is ShareTargetId =>
  typeof value === 'string' && SHARE_TARGETS.some((target) => target.id === value);

/** How far a caption is past the target's limit; 0 when it fits or there is none. */
export function captionOver(target: ShareTarget, text: string): number {
  return target.captionLimit === null ? 0 : Math.max(0, target.count(text) - target.captionLimit);
}

/**
 * Whether the shapes made suit the target: `fits` names the made shapes it
 * suits, `better` the shapes it suits that were not made, best first.
 */
export function shapeAdvice(target: ShareTarget, made: readonly Aspect[]): { readonly fits: readonly Aspect[]; readonly better: readonly Aspect[] } {
  if (target.shapes.length === 0) return { fits: [...made], better: [] };
  return {
    fits: target.shapes.filter((aspect) => made.includes(aspect)),
    better: target.shapes.filter((aspect) => !made.includes(aspect)),
  };
}

// ── Later: posting straight to a connected account ─────────────────────────

/**
 * The place a later "Post directly to a connected account" plugs in (D-225).
 * A poster says which targets it can post to for this person and posts the
 * files with the caption itself. None is registered: the server side is being
 * built behind a switch that stays off, and until a poster is added here the
 * share step offers only the device's own menu and the steps above.
 */
export interface DirectPoster {
  /** Whether this person has a connected account for the target, ready to post. */
  readonly canPost: (target: ShareTargetId) => boolean;
  /** Posts the files with the caption; resolves with where the post can be seen, if known. */
  readonly post: (target: ShareTargetId, files: readonly File[], caption: string) => Promise<{ readonly url: string | null }>;
}

export const DIRECT_POSTERS: readonly DirectPoster[] = [];

/** The poster that can post to this target, if one is registered and connected. */
export function directPosterFor(target: ShareTargetId, posters: readonly DirectPoster[] = DIRECT_POSTERS): DirectPoster | null {
  return posters.find((poster) => poster.canPost(target)) ?? null;
}
