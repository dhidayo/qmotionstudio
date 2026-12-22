import { asJson } from '@/cloud/api';

/** Starred designs in the account (D-219, server/cloud/library.ts). Outcomes, never throws. */
export const libraryApi = {
  star: (id: string) => asJson<{ ok: true }>(`/projects/${encodeURIComponent(id)}/star`, { method: 'POST' }),
  unstar: (id: string) => asJson<{ ok: true }>(`/projects/${encodeURIComponent(id)}/star`, { method: 'DELETE' }),
  /** This device's stars for designs now in the account. */
  carry: (ids: readonly string[]) => asJson<{ ok: true; starred: number }>('/stars', { method: 'POST', json: { ids } }),
};
