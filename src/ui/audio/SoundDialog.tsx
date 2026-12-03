import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useDialogFocus } from '@/ui/shell/useDialogFocus';
import { SOUND_LIBRARY, soundMediaId, type LibrarySound, type SoundKind } from '@/audio/library';
import { loadSound } from '@/media/sounds';
import { useEditor } from '@/state/store';
import { useMediaStore } from '@/ui/media/MediaProvider';
import { noHover } from '@/ui/library/PlayingPreview';
import { Icon } from '@/ui/mobile/Icon';
import { useHoldStill, usePreviewClock } from '@/ui/shell/ClockProvider';
import { useOverlays } from '@/ui/shell/overlays';
import { addSound } from './addSound';
import { auditioning, audition, closeAudition, primeAudition, stopAudition, subscribeAudition } from './audition';
import { libraryBackgrounds } from './placeSound';

/*
 * The sound library's window (D-156). Its own module so it is fetched when
 * first opened, not with the editor (D-173); ./SoundPicker.tsx says what it is.
 */

type Tab = 'all' | SoundKind;

const TABS: readonly { readonly id: Tab; readonly label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'background', label: 'Background music' },
  { id: 'effect', label: 'Effects' },
];

const GROUPS: readonly { readonly kind: SoundKind; readonly title: string; readonly note: string }[] = [
  { kind: 'background', title: 'Background music', note: 'Loops under the whole video · one at a time' },
  { kind: 'effect', title: 'Effects', note: 'Added at the playhead' },
];

export function SoundDialog({ onUseFile, busy }: { onUseFile: () => void; busy: boolean }): React.JSX.Element {
  const close = (): void => { useOverlays.getState().openSoundPicker(false); };
  const media = useMediaStore();
  const showToast = useEditor((s) => s.showToast);
  const background = useEditor((s) => libraryBackgrounds(s.project.audio)[0]?.mediaId ?? null);
  const holdStill = useHoldStill();
  const clock = usePreviewClock();
  const [tab, setTab] = useState<Tab>('all');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState<string | null>(null);
  const playing = useSyncExternalStore(subscribeAudition, auditioning, () => null);
  /** The sound last asked for, so a slow fetch never starts one the person has moved on from. */
  const wanted = useRef<string | null>(null);
  const search = useRef<HTMLInputElement | null>(null);

  // Typing straight away with a keyboard; on a touch screen the search waits to be tapped (D-113).
  useEffect(() => { if (!noHover()) search.current?.focus(); }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') { event.preventDefault(); useOverlays.getState().openSoundPicker(false); }
    };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); };
  }, []);
  // The preview starting again stops a sound being listened to: one thing at a time.
  useEffect(() => clock?.subscribe(() => { if (clock.playing) stopAudition(); }), [clock]);
  // Closing stops it and lets its audio context go.
  useEffect(() => () => { wanted.current = null; closeAudition(); }, []);

  const listen = (sound: LibrarySound): void => {
    if (playing === sound.id || loading === sound.id) {
      wanted.current = null;
      setLoading(null);
      stopAudition();
      return;
    }
    // Inside the click, before anything waits: the only moment iOS lets sound start.
    primeAudition();
    holdStill();
    stopAudition();
    wanted.current = sound.id;
    const play = (): void => {
      const buffer = media.getAudioBuffer(soundMediaId(sound));
      if (!buffer || wanted.current !== sound.id) return;
      audition(sound.id, buffer, { ...(sound.loop ? { loop: sound.loop } : {}), gainDb: sound.defaultGainDb });
    };
    if (media.getAudioBuffer(soundMediaId(sound))) { setLoading(null); play(); return; }
    setLoading(sound.id);
    loadSound(media, sound)
      .then(() => {
        if (wanted.current !== sound.id) return;
        setLoading(null);
        play();
      })
      .catch((error: unknown) => {
        if (wanted.current === sound.id) { wanted.current = null; setLoading(null); }
        console.error(`Could not load the sound "${sound.id}".`, error);
        showToast(error instanceof Error ? error.message : 'That sound could not be loaded.');
      });
  };

  const add = (sound: LibrarySound): void => {
    wanted.current = null;
    stopAudition();
    try {
      showToast(addSound(sound));
    } catch (error: unknown) {
      // §16: never silently.
      console.error(`Could not add the sound "${sound.id}".`, error);
      showToast('That sound could not be added. Try another, or reload the page.');
    }
    close();
  };

  const words = query.trim().toLowerCase().split(/\s+/).filter((word) => word.length > 0);
  const matches = (sound: LibrarySound): boolean => {
    const text = [sound.name, sound.blurb, sound.category, ...sound.tags, sound.kind === 'background' ? 'background music loop' : 'effect sfx'].join(' ').toLowerCase();
    return words.every((word) => text.includes(word));
  };
  const groups = GROUPS
    .filter((group) => tab === 'all' || tab === group.kind)
    .map((group) => ({ ...group, sounds: SOUND_LIBRARY.filter((sound) => sound.kind === group.kind && matches(sound)) }))
    .filter((group) => group.sounds.length > 0);

  // Focus goes in, goes round inside, and comes back when it closes (D-169).
  const dialogBox = useRef<HTMLDivElement>(null);
  useDialogFocus(dialogBox);

  return (
    <div
      ref={dialogBox}
      role="dialog"
      aria-modal="true"
      aria-label="Sounds"
      /* A sheet from the bottom on a phone (D-109), a window on a computer. */
      className="scrim fixed inset-0 z-50 flex flex-col justify-end sm:items-center sm:justify-center sm:p-4"
      onClick={(event) => { if (event.target === event.currentTarget) close(); }}
    >
      {/* The shared window (D-178): frosted, the same header as every picker. */}
      <div className="glass ui-dialog ui-picker sm:w-[760px]">
        <div className="ui-dialog-head">
          <div className="min-w-0 flex-1">
            <h2 className="ui-dialog-title">Add a sound</h2>
            <p className="ui-dialog-note">Upload your own, or listen to one of ours first, then add. Background music loops for the whole video; effects go at the playhead.</p>
          </div>
          <input
            ref={search}
            type="search"
            value={query}
            onChange={(event) => { setQuery(event.target.value); }}
            placeholder="Search sounds"
            aria-label="Search sounds"
            className="ui-field ui-search order-last w-full sm:order-none sm:w-48"
          />
          <button type="button" onClick={close} className="ui-btn ui-btn--secondary min-h-11 sm:min-h-8">
            Close
          </button>
        </div>

        <div className="ui-dialog-bar" role="tablist" aria-label="Kinds of sound">
          {TABS.map(({ id, label }) => {
            const on = tab === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => { setTab(id); }}
                className={`ui-chip ui-chip--pick min-h-8 shrink-0 px-3 text-[12.5px] ${on ? 'chip-on' : 'text-ink-muted'}`}
              >
                {label}
              </button>
            );
          })}
        </div>

        <div className="ui-dialog-body min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <UploadCard busy={busy} onClick={() => { close(); onUseFile(); }} />
          {groups.length === 0 && (
            <p className="ui-empty">No sounds match “{query}”.</p>
          )}
          {groups.map((group) => (
            <section key={group.kind} className="mb-5 last:mb-1" aria-label={group.title}>
              <h3 className="ui-overline mb-2 flex flex-wrap items-baseline gap-x-2">
                {group.title}
                <span className="ui-overline-note">{group.note}</span>
              </h3>
              <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {group.sounds.map((sound) => (
                  <SoundRow
                    key={sound.id}
                    sound={sound}
                    playing={playing === sound.id}
                    loading={loading === sound.id}
                    inUse={background === soundMediaId(sound)}
                    onListen={() => { listen(sound); }}
                    onAdd={() => { add(sound); }}
                  />
                ))}
              </ul>
            </section>
          ))}
        </div>

      </div>
    </div>
  );
}

/**
 * The person's own file, first in the list and drawn as a card of its own so
 * it cannot be missed (D-163). Pressing it closes the library and opens the
 * device's file chooser; the input lives outside the dialog (`SoundPicker`).
 */
function UploadCard({ busy, onClick }: { busy: boolean; onClick: () => void }): React.JSX.Element {
  return (
    <button
      type="button"
      data-sound-upload
      onClick={onClick}
      disabled={busy}
      // The person's own file on the shared drop look (D-178): ink on the sunk band, not the accent.
      className="ui-drop mb-5 flex w-full items-center gap-3 px-3.5 py-3 text-left"
    >
      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-panel text-ink shadow-sm">
        <Icon name="upload" size={20} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] font-semibold text-ink">
          {busy ? 'Reading your file…' : 'Upload your own sound or music'}
        </span>
        <span className="block text-[11.5px] leading-snug text-ink-muted">
          MP3, M4A, WAV or OGG from your device — a song, a voice-over or a single effect. It plays from the start of the video; move or trim it on the timeline.
        </span>
      </span>
      <span aria-hidden className="ui-btn ui-btn--secondary hidden shrink-0 sm:inline-flex">
        Choose a file…
      </span>
    </button>
  );
}

function SoundRow({
  sound,
  playing,
  loading,
  inUse,
  onListen,
  onAdd,
}: {
  sound: LibrarySound;
  playing: boolean;
  loading: boolean;
  inUse: boolean;
  onListen: () => void;
  onAdd: () => void;
}): React.JSX.Element {
  const active = playing || loading;
  const meta = sound.kind === 'background' && sound.loop
    ? `${sound.category} · ${sound.bpm ?? '–'} BPM · loops every ${((sound.loop.endMs - sound.loop.startMs) / 1000).toFixed(1)}s`
    : `${sound.category} · ${(sound.durationMs / 1000).toFixed(1)}s`;
  return (
    <li
      data-sound={sound.id}
      // A row on the shared look; the one playing is ringed in ink on the grey tint (D-178).
      className={`ui-row flex items-center gap-3 px-3 py-2.5 ${active ? 'row-on' : ''}`}
    >
      <button
        type="button"
        onClick={onListen}
        aria-pressed={active}
        aria-label={active ? `Stop ${sound.name}` : `Listen to ${sound.name}`}
        title={active ? 'Stop' : 'Listen'}
        className={`ui-iconbtn ui-iconbtn--edge size-10 shrink-0 rounded-full ${active ? 'chip-on' : 'bg-panel-alt text-ink'}`}
      >
        {loading ? <Spinner /> : playing ? <StopGlyph /> : <PlayGlyph />}
      </button>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-[12px] font-semibold">{sound.name}</span>
          {inUse && (
            <span className="ui-badge ui-badge--quiet shrink-0">In use</span>
          )}
        </div>
        <p className="line-clamp-2 text-[11.5px] leading-snug text-ink-muted">{sound.blurb}</p>
        <p className="tabular mt-0.5 text-[10.5px] text-ink-faint">{meta}</p>
      </div>
      <button
        type="button"
        onClick={onAdd}
        aria-label={`Add ${sound.name}`}
        className="ui-btn ui-btn--secondary min-h-11 shrink-0 sm:min-h-8"
      >
        Add
      </button>
    </li>
  );
}

function PlayGlyph(): React.JSX.Element {
  return <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden><path d="M5 3.2v9.6L12.6 8z" fill="currentColor" /></svg>;
}

function StopGlyph(): React.JSX.Element {
  return <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden><rect x="3" y="3" width="10" height="10" rx="1.5" fill="currentColor" /></svg>;
}

/** Loading a sound: a 24-unit ring on the one icon stroke (D-179), at the small icon size. */
function Spinner(): React.JSX.Element {
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden className="animate-spin" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round">
      <circle cx="12" cy="12" r="9" strokeOpacity="0.3" />
      <path d="M12 3a9 9 0 0 1 9 9" />
    </svg>
  );
}
