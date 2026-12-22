import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useEditor } from '@/state/store';
import { downloadBlob } from '@/export';
import * as actions from '@/document/actions';
import type { Aspect } from '@/core/types';
import { FRAME_SIZES } from '@/export/sizes';
import { SideScroll } from '@/ui/shell/SideScroll';
import {
  captionOver, SHARE_TARGETS, shapeAdvice, shareTarget, stepsFor, targetLink,
  type ShareDevice, type ShareTarget, type ShareTargetId,
} from '@/share/targets';
import { composeCaption, designWords, hashtagsFrom, rememberedShare, rememberShare } from '@/share/caption';

/** One finished file and the frame shape it was made in. */
export type SharedFile = { readonly aspect: Aspect; readonly file: File };

/** "2,200", as the limits are written. */
const thousands = (n: number): string => n.toLocaleString('en-GB');

/** Copies the caption and says so, as one notice (D-191). */
export function copyCaption(caption: string): void {
  if (caption.trim() === '') return;
  const { showToast } = useEditor.getState();
  // Absent outside a secure page, whatever the types say.
  const clipboard = navigator.clipboard as Clipboard | undefined;
  if (clipboard === undefined) {
    showToast('This browser could not copy the caption. Select it in the box and copy it.');
    return;
  }
  clipboard.writeText(caption)
    .then(() => { showToast('Caption copied. Paste it into your post.'); })
    .catch((error: unknown) => {
      console.error('Copying the caption failed.', error);
      showToast('This browser could not copy the caption. Select it in the box and copy it.');
    });
}

/** Whether this browser's own share menu takes these files (and the text, where given). */
export function canShareData(data: ShareData): boolean {
  if (typeof navigator.canShare !== 'function') return false;
  try {
    return navigator.canShare(data);
  } catch {
    return false;
  }
}

/** A touch screen is a phone for the steps; a mouse or trackpad, a computer. */
function deviceInUse(): ShareDevice {
  return typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches ? 'phone' : 'computer';
}

/** The shape a target suits first among those made, else the first made. */
function firstTargetFor(made: readonly SharedFile[]): ShareTargetId {
  const shapes = made.map((m) => m.aspect);
  return SHARE_TARGETS.find((target) => target.shapes.some((aspect) => shapes.includes(aspect)))?.id ?? 'instagram';
}

/**
 * Share (D-225), under what Export made. Where the browser's own share menu
 * takes files — most phones, and some computers — "Share…" opens it with the
 * files and the caption: Instagram, TikTok, WhatsApp, email, whatever this
 * device offers. "Share to…" opens the steps for each platform instead: the
 * file saved, the caption copied, and the platform's own site opened where it
 * has somewhere to post from. A phone that saves to Photos through the share
 * menu already has that menu above, so it is not offered twice.
 */
export function ShareStep({
  kind,
  made,
  toPhotos,
  open,
  onOpen,
}: {
  kind: 'video' | 'image';
  made: readonly SharedFile[];
  /** The files wait for the share menu to reach Photos, rather than being in Downloads (D-125). */
  toPhotos: boolean;
  open: boolean;
  onOpen: (open: boolean) => void;
}): React.JSX.Element {
  const project = useEditor((s) => s.project);
  const caption = project.caption ?? '';
  const panelId = useId();
  const [memory] = useState(() => rememberedShare(project.id));
  const [hashtags, setHashtags] = useState(memory.hashtags);
  const [targetId, setTargetId] = useState<ShareTargetId>(() => memory.target ?? firstTargetFor(made));
  const [outcome, setOutcome] = useState<{ kind: 'shared' } | { kind: 'error'; message: string } | null>(null);
  const text = composeCaption(caption, hashtagsFrom(hashtags));
  const files = useMemo(() => made.map((m) => m.file), [made]);
  const deviceShare = !toPhotos && canShareData({ files: [...files] });

  // Remembered for this design on this device only.
  useEffect(() => { rememberShare(project.id, { target: targetId, hashtags }); }, [project.id, targetId, hashtags]);

  const shareFromDevice = (): void => {
    setOutcome(null);
    // Copied first, in the same press: most apps drop the words when files come with them.
    if (text !== '') copyCaption(text);
    const data: ShareData = { files: [...files], title: project.name };
    const withText: ShareData = text === '' ? data : { ...data, text };
    // Needs the press that called it: the share menu only opens from one.
    navigator.share(canShareData(withText) ? withText : data)
      .then(() => { setOutcome({ kind: 'shared' }); })
      .catch((reason: unknown) => {
        // Closing the menu is a choice, not a failure.
        if (reason instanceof DOMException && reason.name === 'AbortError') return;
        console.error('Sharing the export failed.', reason);
        setOutcome({ kind: 'error', message: reason instanceof Error ? reason.message : String(reason) });
      });
  };

  return (
    <section className="mb-3" aria-label="Share" data-share-step>
      {deviceShare && (
        <>
          <button type="button" onClick={shareFromDevice} className="ui-btn ui-btn--primary min-h-11 w-full text-[14px]" data-share-device aria-describedby={`${panelId}-device`}>
            Share…
          </button>
          <p id={`${panelId}-device`} className="mt-1 mb-2 text-[11px] leading-snug text-ink-faint">
            Opens your device’s share menu, with {made.length === 1 ? 'the file' : 'the files'}{text !== '' ? ' and your caption' : ''}.
          </p>
          {outcome?.kind === 'shared' && (
            <p className="mb-2 text-[11.5px] font-semibold text-ink" role="status" data-shared>✓ Sent where you chose.</p>
          )}
          {outcome?.kind === 'error' && (
            <p className="mb-2 text-[11.5px] text-danger" role="alert">Could not open sharing: {outcome.message}</p>
          )}
        </>
      )}
      <button
        type="button"
        aria-expanded={open}
        aria-controls={`${panelId}-panel`}
        onClick={() => { onOpen(!open); }}
        className="ui-btn ui-btn--secondary flex min-h-9 w-full items-center justify-center gap-1.5 text-[13px] pointer-coarse:min-h-11"
        data-share-to
      >
        Share to…
        <span aria-hidden className={`text-[10px] transition-transform ${open ? 'rotate-180' : ''}`}>▾</span>
      </button>
      {open && (
        <SharePanel
          id={`${panelId}-panel`}
          kind={kind}
          made={made}
          toPhotos={toPhotos}
          target={shareTarget(targetId)}
          onTarget={setTargetId}
          caption={caption}
          hashtags={hashtags}
          onHashtags={setHashtags}
          text={text}
        />
      )}
    </section>
  );
}

function SharePanel({
  id,
  kind,
  made,
  toPhotos,
  target,
  onTarget,
  caption,
  hashtags,
  onHashtags,
  text,
}: {
  id: string;
  kind: 'video' | 'image';
  made: readonly SharedFile[];
  toPhotos: boolean;
  target: ShareTarget;
  onTarget: (id: ShareTargetId) => void;
  caption: string;
  hashtags: string;
  onHashtags: (hashtags: string) => void;
  /** The caption with its hashtags, as posted. */
  text: string;
}): React.JSX.Element {
  const project = useEditor((s) => s.project);
  const dispatch = useEditor((s) => s.dispatch);
  const endInteraction = useEditor((s) => s.endInteraction);
  const field = useId();
  const words = useMemo(() => designWords(project), [project]);
  const link = targetLink(target, { text, title: project.name });
  const over = captionOver(target, text);
  const count = target.count(text);
  const advice = shapeAdvice(target, made.map((m) => m.aspect));
  const noun = kind === 'video' ? 'video' : 'picture';
  const shapeName = (aspect: Aspect): string => `${aspect} ${FRAME_SIZES[aspect].name}`;
  const mail = link?.startsWith('mailto:') === true;
  const [device] = useState(deviceInUse);

  return (
    <div id={id} className="mt-2 rounded-md bg-sunk p-3" data-share-panel={target.id}>
      <TargetChoice chosen={target.id} onChoose={onTarget} />

      {/* The right shape for it, from the shapes Export already makes. */}
      <p className="mt-2 text-[11.5px] leading-snug text-ink-muted" data-share-shape={advice.fits.length > 0 ? 'fits' : 'better'}>
        {advice.fits.length > 0 ? (
          target.shapes.length === 0
            ? <>Any shape suits {target.name}.</>
            : <><span aria-hidden>✓ </span>Your {advice.fits.map(shapeName).join(' and ')} {advice.fits.length === 1 ? `${noun} suits` : `${noun}s suit`} {target.name}.</>
        ) : (
          <>{target.name} suits {target.shapes.map(shapeName).join(', ')} best. Tick {target.shapes.length === 1 ? 'it' : 'one'} under Sizes above and export again.</>
        )}
      </p>

      {/* The caption helper: the project's caption, the hashtags kept on this device, counted for the platform. */}
      <div className="mt-3">
        <div className="mb-1 flex items-baseline justify-between gap-2">
          <label htmlFor={`${field}-caption`} className="text-[11px] text-ink-muted">Caption</label>
          <span id={`${field}-count`} className={`tabular text-[10.5px] ${over > 0 ? 'font-semibold text-danger' : 'text-ink-faint'}`} data-share-count>
            {target.captionLimit === null
              ? `${thousands(count)} ${count === 1 ? 'character' : 'characters'}`
              : `${thousands(count)} of ${thousands(target.captionLimit)}`}
            <span className="sr-only">{target.captionLimit === null ? '' : ` characters ${target.name} takes, hashtags included`}</span>
          </span>
        </div>
        <textarea
          id={`${field}-caption`}
          value={caption}
          rows={3}
          placeholder="Words to post with it."
          onChange={(event) => { dispatch(actions.setCaption(event.target.value)); }}
          onBlur={endInteraction}
          aria-describedby={`${field}-count ${field}-warn`}
          aria-invalid={over > 0 ? true : undefined}
          className="ui-field block w-full resize-y px-2.5 py-1.5 text-[12px] leading-snug"
          data-share-caption
        />
        {words !== '' && caption.trim() === '' && (
          <button type="button" onClick={() => { dispatch(actions.setCaption(words)); endInteraction(); }} className="ui-btn ui-btn--secondary ui-btn--sm mt-1.5" data-share-words>
            Use the words in your design
          </button>
        )}
        <label htmlFor={`${field}-tags`} className="mt-2 mb-1 block text-[11px] text-ink-muted">Hashtags <span className="text-ink-faint">(optional)</span></label>
        <input
          id={`${field}-tags`}
          type="text"
          value={hashtags}
          onChange={(event) => { onHashtags(event.target.value); }}
          placeholder="launch, summer, newin"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          aria-describedby={`${field}-tags-about`}
          className="ui-field block min-h-8 w-full px-2.5 text-[12px] pointer-coarse:min-h-11"
          data-share-hashtags
        />
        <p id={`${field}-tags-about`} className="mt-1 text-[10.5px] leading-snug text-ink-faint">
          Added after the caption, each with a #. Remembered for this design on this device.
        </p>
        <p id={`${field}-warn`} aria-live="polite" className="text-[11.5px] leading-snug text-danger" data-share-warning={over > 0 ? '' : undefined}>
          {over > 0 && <>{thousands(over)} {over === 1 ? 'character' : 'characters'} too long for {target.name}. Shorten it before you post.</>}
        </p>
        <button
          type="button"
          onClick={() => { copyCaption(text); }}
          disabled={text === ''}
          aria-label={`Copy the caption for ${target.name}`}
          className="ui-btn ui-btn--secondary mt-1.5 min-h-9 w-full text-[13px] pointer-coarse:min-h-11"
          data-share-copy
        >
          Copy
        </button>
      </div>

      {/* The steps, honestly: what this page does, then what the person does there. */}
      <ol className="mt-3 grid list-decimal gap-1 pl-5 text-[11.5px] leading-snug text-ink" data-share-steps>
        <li>
          {toPhotos
            ? <>Save the {made.length === 1 ? noun : `${noun}s`} to your phone with the button above.</>
            : <>Your {made.length === 1 ? noun : `${noun}s`} {made.length === 1 ? 'is' : 'are'} in your downloads.{' '}
                <button type="button" onClick={() => { for (const m of made) downloadBlob(m.file, m.file.name); }} className="font-semibold underline underline-offset-2" data-share-download>
                  Download again
                </button></>}
        </li>
        {text !== '' && link !== null && <li>Your caption is copied when you {mail ? 'write the email' : `open ${target.name}`}.</li>}
        {stepsFor(target, device).map((step) => <li key={step}>{step}</li>)}
      </ol>

      {/*
        Where "Post directly to a connected account" will go (D-225): when
        `directPosterFor(target.id)` finds a poster, a "Post to …" button sits
        here, above the link. None is registered yet.
      */}
      {link !== null && (
        <a
          href={link}
          {...(mail ? {} : { target: '_blank' })}
          rel="noopener noreferrer"
          onClick={() => { if (text !== '') copyCaption(text); }}
          className="ui-btn ui-btn--primary mt-3 flex min-h-11 w-full items-center justify-center text-[14px] no-underline"
          data-share-open={target.id}
        >
          {target.route.opens}
          {!mail && <span className="sr-only"> (opens in a new tab)</span>}
        </a>
      )}
    </div>
  );
}

/**
 * Where to: one chip per platform, chosen in ink (D-178), in a row that
 * scrolls sideways rather than wrapping (D-179). A radio group: Tab reaches
 * the chosen one, the arrows move and choose.
 */
function TargetChoice({ chosen, onChoose }: { chosen: ShareTargetId; onChoose: (id: ShareTargetId) => void }): React.JSX.Element {
  const row = useRef<HTMLDivElement>(null);
  const label = useId();
  const move = (event: React.KeyboardEvent, index: number): void => {
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    const to = event.key === 'Home' ? 0 : event.key === 'End' ? SHARE_TARGETS.length - 1 : step === 0 ? null : (index + step + SHARE_TARGETS.length) % SHARE_TARGETS.length;
    const next = to === null ? undefined : SHARE_TARGETS[to];
    if (next === undefined) return;
    event.preventDefault();
    onChoose(next.id);
    row.current?.querySelector<HTMLElement>(`[data-share-target="${next.id}"]`)?.focus();
  };
  return (
    <div ref={row}>
      <p className="mb-1 text-[11px] text-ink-muted" id={label}>Where to</p>
      <SideScroll watch={SHARE_TARGETS.length} className="gap-1.5" rowProps={{ role: 'radiogroup', 'aria-labelledby': label }}>
        {SHARE_TARGETS.map((target, index) => {
          const on = target.id === chosen;
          return (
            <button
              key={target.id}
              type="button"
              role="radio"
              aria-checked={on}
              tabIndex={on ? 0 : -1}
              onClick={() => { onChoose(target.id); }}
              onKeyDown={(event) => { move(event, index); }}
              className={`ui-chip ui-chip--pick min-h-8 shrink-0 px-3 text-[12.5px] ${on ? 'chip-on' : 'text-ink-muted'}`}
              data-share-target={target.id}
            >
              {target.name}
            </button>
          );
        })}
      </SideScroll>
    </div>
  );
}
