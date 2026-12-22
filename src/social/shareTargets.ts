import { connectedAccounts, post, socialStatus, uploadForPosting, waitForPost } from './api';
import { PLATFORMS, isSocialMediaType, type SocialAccount, type SocialPost } from './rules';

/**
 * "Post to <platform>" for the share sheet after export (D-226, part two of
 * "Share to social media"). The sheet itself, and its `ShareTarget`
 * interface, are part one's; this only provides targets in a shape that fits
 * it, and only when the server says posting is on and the person has
 * connected an account. Otherwise it gives none, and the sheet shows only the
 * device's own sharing.
 *
 * Written against the shape part one is expected to have: an id, a label, a
 * check that the file suits, and a `share` that does it. If part one's names
 * differ, an adapter of a few lines maps these onto them.
 */

export type ShareOptions = {
  /** The words for the post. */
  readonly caption: string;
  /** YouTube's title; the file's name when left out. */
  readonly title?: string;
  /** Who can see it, where the platform asks; private unless the person chose otherwise. */
  readonly privacy?: 'public' | 'private';
  readonly onProgress?: (fraction: number) => void;
};

export type ShareResult = { readonly ok: true; readonly url: string | null; readonly message: string } | { readonly ok: false; readonly message: string };

export type SocialShareTarget = {
  readonly id: string;
  /** "Post to Instagram (@name)". */
  readonly label: string;
  readonly kind: 'social';
  /** Whether this target takes this file. */
  readonly accepts: (file: Blob) => boolean;
  readonly share: (file: Blob, options: ShareOptions) => Promise<ShareResult>;
};

function said(result: SocialPost, name: string): ShareResult {
  if (result.status === 'posted') return { ok: true, url: result.url, message: `Posted to ${name}.` };
  return { ok: false, message: result.message ?? `It could not be posted to ${name}.` };
}

function targetFor(account: SocialAccount): SocialShareTarget {
  const facts = PLATFORMS[account.platform];
  const name = facts.name;
  return {
    id: `social:${account.id}`,
    label: `Post to ${name} (${account.name})`,
    kind: 'social',
    accepts: (file) => {
      if (!isSocialMediaType(file.type)) return false;
      if (file.type.startsWith('video/')) return facts.video;
      // Instagram fetches pictures as JPEG only.
      return facts.image && (account.platform !== 'instagram' || file.type === 'image/jpeg');
    },
    share: async (file, options) => {
      const uploaded = await uploadForPosting(file, options.onProgress);
      if (!uploaded.ok) return { ok: false, message: uploaded.message };
      const sent = await post({
        mediaId: uploaded.data.id,
        accountIds: [account.id],
        caption: options.caption,
        ...(options.title === undefined ? {} : { title: options.title }),
        privacy: options.privacy ?? 'private',
      });
      if (!sent.ok) return { ok: false, message: sent.message };
      const first = sent.data[0];
      if (first === undefined) return { ok: false, message: `It could not be posted to ${name}.` };
      if (first.status !== 'processing') return said(first, name);
      const settled = await waitForPost(first.id);
      return settled.ok ? said(settled.data, name) : { ok: false, message: settled.message };
    },
  };
}

/** The share sheet's social targets: none while posting is off, or with no account connected. */
export async function socialShareTargets(): Promise<SocialShareTarget[]> {
  const status = await socialStatus();
  if (status === null) return [];
  const accounts = await connectedAccounts();
  if (!accounts.ok) return [];
  return accounts.data.filter((account) => status.platforms.includes(account.platform)).map(targetFor);
}
