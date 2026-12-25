import { create } from 'zustand';
import type { AiCredits } from '@/ai/api';
import { fetchSubtitlesStatus, type SubtitlesStatus } from './api';

/**
 * Whether subtitles are on for this person, and their AI credits (D-239),
 * read the first time a video's panel asks; and which source the subtitles
 * window was opened for. While subtitles are off the studio shows nothing
 * of them, but subtitles already in a design are still drawn and exported.
 */

type SubtitlesState = {
  readonly status: SubtitlesStatus;
  /** Null while closed; otherwise the source it opened on (`video:<layer id>`), or '' for none in particular. */
  readonly open: string | null;
  readonly setOpen: (open: string | null) => void;
  readonly setCredits: (credits: AiCredits) => void;
  readonly refresh: () => Promise<void>;
};

let asked: Promise<void> | null = null;

export const useSubtitles = create<SubtitlesState>((set, get) => ({
  status: { enabled: false },
  open: null,
  setOpen: (open) => { set({ open }); },
  setCredits: (credits) => {
    const { status } = get();
    if (status.enabled && status.signedIn) set({ status: { ...status, credits } });
  },
  refresh: async () => { set({ status: await fetchSubtitlesStatus() }); },
}));

/** Asks once a session whether subtitles are on; later calls share the answer. */
export function askSubtitlesStatus(): Promise<void> {
  asked ??= useSubtitles.getState().refresh();
  return asked;
}

export function openSubtitles(sourceId = ''): void {
  useSubtitles.getState().setOpen(sourceId);
}
