import { useId, useMemo, useRef, useState } from 'react';
import { useEditor } from '@/state/store';
import { useMediaRevision, useMediaStore } from '@/ui/media/MediaProvider';
import { useDialogFocus } from '@/ui/shell/useDialogFocus';
import { usePreviewClock } from '@/ui/shell/ClockProvider';
import { isSoundId } from '@/audio/library';
import { newId } from '@/document/defaults';
import type { SubtitleLine, SubtitleLook, Subtitles } from '@/document/types';
import {
  addSubtitleLines,
  deleteSubtitleLine,
  removeSubtitles,
  setSubtitleText,
  setSubtitleTime,
  setSubtitlesShown,
  setSubtitlesStyle,
} from '@/document/actions/subtitles';
import { creditWords, resetDay } from '@/ai/status';
import { downloadBlob } from '@/export/index';
import { fileStem } from '@/export/config';
import { SUBTITLE_LANGUAGES, transcribePart, type SubtitleLanguage } from './api';
import { cardTime, linesFromSegments, maxCharsFor, parseCardTime, readSubtitles, subtitleAt, toSrt } from './lines';
import { sourceCost, speechSources, type SpeechSource } from './sources';
import { renderSpeech } from './speech';
import { SPEECH_PART_MS, SPEECH_SAMPLE_RATE, encodeWav, hasSound, speechParts } from './wav';
import { useSubtitles } from './status';
import { PrivacySectionLink } from '@/ui/shell/LegalLinks';

/**
 * The subtitles window (D-239): write out what is said in a video, then
 * read the lines through, fix a word or a time, and choose how they look.
 * Every change is an action, so it is saved and undone with the design.
 *
 * Writing them out sends only that clip's sound, to Cloudflare, and the
 * window says so before anything is sent.
 */

const LANGUAGE_NAMES: Record<string, string> = { en: 'English', fr: 'French', yo: 'Yoruba', ha: 'Hausa', ig: 'Igbo', pcm: 'Nigerian Pidgin' };

export function SubtitlesDialog({ startSource, onClose }: { startSource: string; onClose: () => void }): React.JSX.Element {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const project = useEditor((s) => s.project);
  const dispatch = useEditor((s) => s.dispatch);
  const media = useMediaStore();
  const revision = useMediaRevision();
  const status = useSubtitles((s) => s.status);
  const setCredits = useSubtitles((s) => s.setCredits);

  const subtitles = readSubtitles(project);
  const sources = useMemo(
    () => speechSources(project, { soundOf: media.videoSoundOf, isLibrary: isSoundId, nameOf: (mediaId) => media.get(mediaId)?.name ?? null }),
    // The media revision changes as videos finish decoding.
    [project, media, revision],
  );
  const [writing, setWriting] = useState(subtitles === null);
  const [sourceId, setSourceId] = useState(sources.some((s) => s.id === startSource) ? startSource : (sources[0]?.id ?? ''));
  const [language, setLanguage] = useState<SubtitleLanguage>('auto');
  const [working, setWorking] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useDialogFocus(box, { onEscape: () => { if (working === null) onClose(); } });

  const source = sources.find((s) => s.id === sourceId) ?? null;
  const credits = status.enabled && status.signedIn ? status.credits : null;
  const perMinute = status.enabled && status.signedIn ? status.perMinute : 1;
  const cost = source === null ? 0 : sourceCost(source.endMs - source.startMs, perMinute, SPEECH_PART_MS);
  const enough = credits === null || credits.remaining >= cost;
  const canWrite = status.enabled && status.signedIn && source !== null && enough && working === null;

  const write = async (from: SpeechSource): Promise<void> => {
    setNote(null);
    setWorking('Getting the sound ready…');
    try {
      const samples = await renderSpeech(from, (mediaId) => media.getAudioBuffer(mediaId));
      if (samples === null) {
        setNote('This sound has not loaded yet. Wait a moment and try again.');
        return;
      }
      const parts = speechParts(samples);
      const lines: SubtitleLine[] = [];
      let heard: string | null = null;
      let doneUntil = from.startMs;
      let failed: string | null = null;
      for (const [index, part] of parts.entries()) {
        const partStart = from.startMs + part.offsetMs;
        const partEnd = Math.min(from.endMs, partStart + (part.samples.length / SPEECH_SAMPLE_RATE) * 1000);
        if (hasSound(part.samples)) {
          setWorking(parts.length > 1 ? `Writing subtitles… part ${String(index + 1)} of ${String(parts.length)}` : 'Writing subtitles…');
          const answer = await transcribePart(encodeWav(part.samples), language);
          if (answer.credits !== undefined) setCredits(answer.credits);
          if (!answer.ok) {
            failed = answer.message;
            break;
          }
          heard ??= answer.language;
          lines.push(...linesFromSegments(answer.segments, {
            offsetMs: partStart,
            rangeStartMs: partStart,
            rangeEndMs: partEnd,
            maxChars: maxCharsFor(project.aspect),
            newId: () => newId('sub'),
          }));
        }
        doneUntil = partEnd;
      }
      if (lines.length > 0) {
        dispatch(addSubtitleLines(lines, from.startMs, doneUntil, heard));
        setWriting(false);
      }
      if (failed !== null) setNote(lines.length > 0 ? `${failed} The subtitles written before it stopped are in.` : failed);
      else if (lines.length === 0) setNote('No speech was heard in this sound, so no subtitles were added.');
    } catch (error: unknown) {
      console.error('Could not prepare the sound for subtitles.', error);
      setNote('The sound could not be prepared on this device. Try again, or try another browser.');
    } finally {
      setWorking(null);
    }
  };

  const download = (): void => {
    if (subtitles === null) return;
    downloadBlob(new Blob([toSrt(subtitles.lines)], { type: 'application/x-subrip' }), `${fileStem(project.name)}.srt`);
  };

  return (
    <div
      ref={box}
      role="dialog"
      aria-modal="true"
      aria-labelledby={`${id}-title`}
      data-subtitles-dialog
      className="scrim fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6"
      onClick={(event) => { if (event.target === event.currentTarget && working === null) onClose(); }}
    >
      <div className="glass ui-dialog flex max-h-full w-[600px] max-w-full flex-col">
        <div className="ui-dialog-head">
          <div className="min-w-0 flex-1">
            <h2 id={`${id}-title`} className="ui-dialog-title">Subtitles</h2>
            <p className="ui-dialog-note">
              {writing ? 'The words said in this design, written out and timed to the video.' : 'Check the words and times. They are part of the design, and of the exported video.'}
            </p>
          </div>
          <button type="button" onClick={onClose} disabled={working !== null} className="ui-btn ui-btn--secondary pointer-coarse:ui-close">
            Done
          </button>
        </div>
        <div className="ui-dialog-body min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {writing ? (
            <WriteForm
              id={id}
              sources={sources}
              sourceId={sourceId}
              onSource={setSourceId}
              language={language}
              onLanguage={setLanguage}
              working={working}
              canWrite={canWrite}
              onWrite={() => { if (source !== null) void write(source); }}
              onBack={subtitles === null ? null : () => { setWriting(false); setNote(null); }}
              replacing={subtitles !== null && source !== null && subtitles.lines.some((line) => line.endMs > source.startMs && line.startMs < source.endMs)}
              cut={source?.cut === true}
              creditLine={
                !status.enabled ? 'Writing subtitles is not available at the moment. You can still change the ones in this design.'
                  : !status.signedIn ? 'Sign in to write subtitles.'
                    : credits === null ? 'Reading your credits…'
                      : `Uses up to ${creditWords(cost)} (${creditWords(perMinute)} a minute of sound) · ${creditWords(credits.remaining)} left this month, more on ${resetDay(credits.resetsAt)}`
              }
              notEnough={credits !== null && !enough ? `This needs ${creditWords(cost)} and you have ${creditWords(credits.remaining)} left. They start again on ${resetDay(credits.resetsAt)}.` : null}
            />
          ) : subtitles !== null ? (
            <Editor
              subtitles={subtitles}
              onWriteAgain={sources.length > 0 && status.enabled ? () => { setWriting(true); setNote(null); } : null}
              onDownload={download}
              onRemove={() => { dispatch(removeSubtitles()); setWriting(true); }}
            />
          ) : null}
          {note !== null && <p role="alert" className="m-0 mt-3 text-[12px] leading-snug text-danger" data-subtitles-note>{note}</p>}
        </div>
      </div>
    </div>
  );
}

function WriteForm({
  id, sources, sourceId, onSource, language, onLanguage, working, canWrite, onWrite, onBack, replacing, cut, creditLine, notEnough,
}: {
  id: string;
  sources: readonly SpeechSource[];
  sourceId: string;
  onSource: (id: string) => void;
  language: SubtitleLanguage;
  onLanguage: (language: SubtitleLanguage) => void;
  working: string | null;
  canWrite: boolean;
  onWrite: () => void;
  onBack: (() => void) | null;
  replacing: boolean;
  cut: boolean;
  creditLine: string;
  notEnough: string | null;
}): React.JSX.Element {
  if (sources.length === 0) {
    return <p className="m-0 text-[12.5px] text-ink-muted">Add a video with sound to the design first. Its words can then be written out here.</p>;
  }
  return (
    <form onSubmit={(event) => { event.preventDefault(); onWrite(); }} className="flex flex-col gap-3" data-subtitles-write>
      {sources.length > 1 && (
        <div>
          <label htmlFor={`${id}-source`} className="mb-1 block text-[11px] text-ink-muted">Sound to write out</label>
          <select id={`${id}-source`} value={sourceId} onChange={(event) => { onSource(event.target.value); }} disabled={working !== null}
            className="ui-field block w-full px-2 py-1.5 text-[13px]">
            {sources.map((s) => (
              <option key={s.id} value={s.id}>{s.kind === 'video' ? 'Video' : 'Sound'}: {s.name} ({cardTime(s.startMs)}–{cardTime(s.endMs)})</option>
            ))}
          </select>
        </div>
      )}
      <div>
        <label htmlFor={`${id}-language`} className="mb-1 block text-[11px] text-ink-muted">Language spoken</label>
        <select id={`${id}-language`} value={language} onChange={(event) => { onLanguage(event.target.value as SubtitleLanguage); }} disabled={working !== null}
          className="ui-field block w-full px-2 py-1.5 text-[13px]" data-subtitles-language>
          {SUBTITLE_LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
        </select>
        <p className="m-0 mt-1 text-[11px] leading-snug text-ink-faint">
          Igbo and Nigerian Pidgin are not offered yet: the service does not know them by name. Pidgin usually comes out as English.
        </p>
      </div>
      {cut && <p className="m-0 text-[11.5px] text-ink-muted">Only the first ten minutes of this sound are written out.</p>}
      {replacing && <p className="m-0 text-[11.5px] text-ink-muted">The subtitles already over this part of the video are replaced.</p>}
      <p className="m-0 rounded-md bg-sunk px-2.5 py-2 text-[11.5px] leading-snug text-ink-muted" data-subtitles-privacy>
        The sound of this clip, and nothing else from your design, is sent to Cloudflare, which runs the app, to be written out.
        It is not kept, and the words come straight back to you. We keep only how many credits you use.{' '}
        <PrivacySectionLink section="subtitles" />.
      </p>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="m-0 text-[11.5px] text-ink-muted" data-subtitles-credits>{creditLine}</p>
        <div className="flex gap-2">
          {onBack !== null && (
            <button type="button" onClick={onBack} disabled={working !== null} className="ui-btn ui-btn--secondary pointer-coarse:min-h-11">Back</button>
          )}
          <button type="submit" disabled={!canWrite} className="ui-btn ui-btn--primary pointer-coarse:min-h-11" data-subtitles-make>
            {working ?? 'Write subtitles'}
          </button>
        </div>
      </div>
      {notEnough !== null && <p className="m-0 text-[11.5px] text-ink-muted">{notEnough}</p>}
    </form>
  );
}

/** The four looks (D-239, D-243), two to a row on a phone. */
const LOOK_OPTIONS: readonly { value: SubtitleLook; label: string }[] = [
  { value: 'box', label: 'Box' },
  { value: 'outline', label: 'Outline' },
  { value: 'words', label: 'Word by word' },
  { value: 'big', label: 'Big words' },
];

function Seg<T extends string>({ label, value, options, onChange, wrap = false }: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
  /** Two to a row on a narrow screen, so longer names are never cut short. */
  wrap?: boolean;
}): React.JSX.Element {
  return (
    <fieldset className="m-0 min-w-0 border-0 p-0">
      <legend className="mb-1 text-[11px] text-ink-muted">{label}</legend>
      <div role="group" aria-label={label} className={wrap ? 'ui-seg grid grid-cols-2 sm:grid-cols-4' : 'ui-seg grid'}
        style={wrap ? undefined : { gridTemplateColumns: `repeat(${String(options.length)}, minmax(0, 1fr))` }}>
        {options.map((option) => (
          <button key={option.value} type="button" aria-pressed={option.value === value} onClick={() => { onChange(option.value); }}
            className="ui-seg-opt min-h-7 truncate px-1.5 py-1 text-[11.5px] pointer-coarse:min-h-10">
            {option.label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function Editor({ subtitles, onWriteAgain, onDownload, onRemove }: {
  subtitles: Subtitles;
  onWriteAgain: (() => void) | null;
  onDownload: () => void;
  onRemove: () => void;
}): React.JSX.Element {
  const dispatch = useEditor((s) => s.dispatch);
  const setPlayhead = useEditor((s) => s.setPlayhead);
  const clock = usePreviewClock();
  // As the timeline does: the preview stops at the line, so it can be read against the video.
  const goTo = (at: number): void => {
    clock?.pause();
    clock?.seek(at);
    setPlayhead(at);
  };
  // Only the line on screen, so playing does not draw the whole list again every frame.
  const current = useEditor((s) => subtitleAt(subtitles, s.playheadMs)?.id ?? null);
  const language = subtitles.language === undefined ? null : LANGUAGE_NAMES[subtitles.language] ?? null;
  return (
    <div className="flex flex-col gap-3" data-subtitles-editor>
      <button
        type="button"
        role="switch"
        aria-checked={subtitles.shown}
        onClick={() => { dispatch(setSubtitlesShown(!subtitles.shown)); }}
        className="flex w-full items-center justify-between rounded-md border border-edge bg-panel px-2.5 py-2 text-[12.5px]"
        data-subtitles-shown={subtitles.shown ? 'on' : 'off'}
      >
        <span>Show subtitles on the video</span>
        <span className="grid h-4 w-7 shrink-0 items-center rounded-full px-0.5" style={{ background: subtitles.shown ? 'var(--c-accent)' : 'var(--c-edge-field)' }}>
          <span className="h-3 w-3 rounded-full bg-white" style={{ justifySelf: subtitles.shown ? 'end' : 'start' }} />
        </span>
      </button>
      <div className="grid grid-cols-2 gap-2" style={subtitles.shown ? undefined : { opacity: 0.5 }} data-subtitles-style>
        <div className="col-span-2">
          <Seg label="Look" wrap value={subtitles.look} options={LOOK_OPTIONS} onChange={(look) => { dispatch(setSubtitlesStyle({ look })); }} />
          {(subtitles.look === 'words' || subtitles.look === 'big') && (
            <p className="m-0 mt-1 text-[11.5px] text-ink-muted" data-subtitles-look-hint>
              {subtitles.look === 'big' ? 'One to three big words at a time. ' : ''}The word being said lights up in your brand’s accent colour, or yellow if the accent would be hard to read.
            </p>
          )}
        </div>
        <Seg label="Place" value={subtitles.place} options={[{ value: 'bottom', label: 'Bottom' }, { value: 'top', label: 'Top' }]}
          onChange={(place) => { dispatch(setSubtitlesStyle({ place })); }} />
        <Seg label="Size" value={subtitles.size} options={[{ value: 'small', label: 'Small' }, { value: 'medium', label: 'Medium' }, { value: 'large', label: 'Large' }]}
          onChange={(size) => { dispatch(setSubtitlesStyle({ size })); }} />
      </div>
      <p className="m-0 text-[11.5px] text-ink-muted">
        {subtitles.lines.length === 1 ? '1 line' : `${String(subtitles.lines.length)} lines`}
        {language !== null ? ` · heard as ${language}` : ''}. Times are minutes:seconds; choose a time to play from there.
      </p>
      <ol className="m-0 flex list-none flex-col gap-2 p-0" aria-label="Subtitle lines">
        {subtitles.lines.map((line, index) => (
          <li key={line.id} data-subtitle-line={line.id} aria-current={current === line.id ? 'true' : undefined}
            className={`rounded-md border px-2 py-2 ${current === line.id ? 'border-ink' : 'border-edge'}`}>
            <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
              <button type="button" onClick={() => { goTo(line.startMs); }} className="ui-btn ui-btn--secondary min-h-7 px-2 text-[11.5px] pointer-coarse:min-h-10"
                aria-label={`Play line ${String(index + 1)} from ${cardTime(line.startMs)}`}>
                {String(index + 1)}
              </button>
              <TimeField label={`Line ${String(index + 1)} starts`} value={line.startMs} onCommit={(ms) => { dispatch(setSubtitleTime(line.id, 'start', ms)); }} />
              <span aria-hidden="true" className="text-ink-faint">–</span>
              <TimeField label={`Line ${String(index + 1)} ends`} value={line.endMs} onCommit={(ms) => { dispatch(setSubtitleTime(line.id, 'end', ms)); }} />
              <button type="button" onClick={() => { dispatch(deleteSubtitleLine(line.id)); }}
                className="ui-btn ui-btn--secondary ml-auto min-h-7 px-2 text-[11.5px] pointer-coarse:min-h-10" aria-label={`Delete line ${String(index + 1)}`}>
                Delete
              </button>
            </div>
            <textarea
              value={line.text}
              rows={2}
              maxLength={200}
              aria-label={`Line ${String(index + 1)} words`}
              onChange={(event) => { dispatch(setSubtitleText(line.id, event.target.value)); }}
              className="ui-field block w-full resize-none px-2 py-1 text-[13px] leading-snug"
            />
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={onDownload} className="ui-btn ui-btn--secondary pointer-coarse:min-h-11" data-subtitles-srt>Download .srt</button>
        {onWriteAgain !== null && (
          <button type="button" onClick={onWriteAgain} className="ui-btn ui-btn--secondary pointer-coarse:min-h-11">Write again…</button>
        )}
        <button type="button" onClick={onRemove} className="ui-btn ui-btn--danger ml-auto pointer-coarse:min-h-11" data-subtitles-remove>Remove subtitles</button>
      </div>
    </div>
  );
}

/** A time on a card, typed as "0:03.2"; a time that is not one goes back to what it was. */
function TimeField({ label, value, onCommit }: { label: string; value: number; onCommit: (ms: number) => void }): React.JSX.Element {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = (): void => {
    if (draft === null) return;
    const ms = parseCardTime(draft);
    if (ms !== null) onCommit(ms);
    setDraft(null);
  };
  return (
    <input
      type="text"
      inputMode="decimal"
      aria-label={label}
      value={draft ?? cardTime(value)}
      onFocus={() => { setDraft(cardTime(value)); }}
      onChange={(event) => { setDraft(event.target.value); }}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') { event.preventDefault(); commit(); }
        if (event.key === 'Escape') { event.stopPropagation(); setDraft(null); }
      }}
      className="ui-field w-[4.6rem] px-1.5 py-1 text-center text-[12px] tabular-nums"
    />
  );
}

export default SubtitlesDialog;
