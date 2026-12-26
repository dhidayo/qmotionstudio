import { create } from 'zustand';
import { fetchAiStatus, type AiCredits, type AiFeatures, type AiStatus } from './api';

/**
 * Whether AI design is on for this person, and their credits (D-230), read
 * once when the studio opens and again after each use. While it is off —
 * the default, until the owner adds a key and approves the privacy wording —
 * the studio shows nothing of it.
 *
 * Kept apart from the dialogs, which carry the template catalogue, so the
 * menu can ask without fetching them.
 */

type AiState = {
  readonly status: AiStatus;
  /** "Describe your design" is open. */
  readonly describing: boolean;
  readonly setDescribing: (open: boolean) => void;
  /** "Change it by asking" is open (D-238). */
  readonly changing: boolean;
  readonly setChanging: (open: boolean) => void;
  readonly setCredits: (credits: AiCredits) => void;
  readonly refresh: () => Promise<void>;
};

export const useAi = create<AiState>((set, get) => ({
  status: { enabled: false },
  describing: false,
  setDescribing: (describing) => { set({ describing }); },
  changing: false,
  setChanging: (changing) => { set({ changing }); },
  setCredits: (credits) => {
    const { status } = get();
    if (status.enabled && status.signedIn) set({ status: { ...status, credits } });
  },
  refresh: async () => { set({ status: await fetchAiStatus() }); },
}));

/**
 * AI is switched on and offered: signed out, it says to sign in. With a
 * feature, only when the admin has that one on too (D-242).
 */
export function aiOffered(status: AiStatus = useAi.getState().status, feature?: keyof AiFeatures): boolean {
  if (!status.enabled) return false;
  return feature === undefined || status.features[feature];
}

/** The menu entry, the same on a computer and a phone. */
export const DESCRIBE_LABEL = 'Describe your design…';
export const DESCRIBE_HINT = 'Three designs made from your words';

export function openDescribeDesign(): void {
  useAi.getState().setDescribing(true);
}

/** "Change it by asking" (D-238), in the menu beside Describe your design. */
export const CHANGE_LABEL = 'Change it by asking…';
export const CHANGE_HINT = 'Say what to change in this design';

export function openChangeByAsking(): void {
  useAi.getState().setChanging(true);
}

/** "1 Jan", the day the credits start again. */
export function resetDay(resetsAt: number): string {
  return new Date(resetsAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

export function creditWords(credits: number): string {
  return `${String(credits)} ${credits === 1 ? 'credit' : 'credits'}`;
}
