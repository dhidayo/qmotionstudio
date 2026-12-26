import { useEffect, useRef } from 'react';
import type { PreviewClock } from '@/core/time/clock';
import { clockText } from '@/core/audio/voiceTake';
import type { MediaStore } from '@/media/store';
import { useDialogFocus } from '@/ui/shell/useDialogFocus';
import { attachVoiceOver, cancelVoiceOver, stopVoiceOver, useVoiceOver } from './voiceOver';
import { HEADPHONES_WHY, setHearDesignWhileRecording, useHearDesignWhileRecording } from './headphones';

/**
 * The voice-over take in progress (D-240): asking for the microphone, the
 * 3-2-1, then Recording with the time so far and Stop.
 *
 * A small window at the top, so the video playing underneath stays in view;
 * the rest of the studio cannot be touched until the take ends, because an
 * edit made mid-take would move what is being spoken over. The state is said
 * in words ("Recording", "Recording in 2"), with a dot beside it, never by
 * colour alone; every button is a real button at least 44 pixels square, and
 * Escape stops (keeping what was said) as Stop does.
 *
 * Before the take rolls, a switch says whether the person is wearing
 * headphones (D-244): if so, the design is heard during the take, lowered as
 * it will be under the voice; if not, the studio stays silent.
 */
export function VoiceOverRecorder({ clock, media }: { clock: PreviewClock; media: MediaStore }): React.JSX.Element | null {
  useEffect(() => attachVoiceOver(clock, media), [clock, media]);
  const phase = useVoiceOver((s) => s.phase);
  if (phase === 'idle') return null;
  return <TakePanel />;
}

function TakePanel(): React.JSX.Element {
  const { phase, count, startMs, elapsedMs, replaceId } = useVoiceOver();
  const headphones = useHearDesignWhileRecording();
  const box = useRef<HTMLDivElement>(null);
  const stopButton = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  useDialogFocus(box, { onEscape: stopVoiceOver });

  // The button that matters most has focus: Cancel while waiting, Stop once recording.
  useEffect(() => {
    if (phase === 'recording') stopButton.current?.focus();
    else if (phase === 'asking' || phase === 'countIn') cancelButton.current?.focus();
  }, [phase]);

  const what = replaceId !== null ? 'Re-record voice-over' : 'Record voice-over';
  const title = phase === 'asking'
    ? 'Allow the microphone'
    : phase === 'countIn'
      ? `Recording in ${String(count)}`
      : phase === 'recording'
        ? 'Recording'
        : 'Saving the voice-over…';
  const note = phase === 'asking'
    ? 'Your browser asks to use the microphone. The recording stays on this device, and is saved only with this design.'
    : phase === 'countIn'
      ? headphones
        ? `Get ready. The video plays from ${clockText(startMs)}, with its sound in your headphones.`
        : `Get ready. The video plays from ${clockText(startMs)} with its sound off, so only your voice is recorded.`
      : phase === 'recording'
        ? 'Speak over the video. Press Stop when you are done; the take also ends with the video.'
        : 'Laying the take over the video.';
  const beforeRoll = phase === 'asking' || phase === 'countIn';

  return (
    <div
      ref={box}
      role="dialog"
      aria-modal="true"
      aria-label={what}
      data-voice-take={phase}
      className="fixed inset-0 z-50"
    >
      <div className="glass ui-dialog absolute left-1/2 top-3 w-[min(380px,calc(100vw-24px))] -translate-x-1/2 p-4">
        <div className="flex items-start gap-3">
          <TakeMark phase={phase} count={count} />
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-semibold leading-6" role="status" aria-live="polite" data-voice-title>
              {title}
            </p>
            {phase === 'recording' && (
              <p className="tabular text-[13px] font-medium text-ink-muted" role="timer" aria-label={`Recorded ${clockText(elapsedMs)}`}>
                {clockText(elapsedMs)} <span className="text-ink-faint">from {clockText(startMs)}</span>
              </p>
            )}
            <p className="mt-1 text-[12px] leading-[17px] text-ink-muted">{note}</p>
          </div>
        </div>
        {beforeRoll && <HeadphonesSwitch on={headphones} />}
        <div className="ui-dialog-foot mt-4">
          {phase !== 'saving' && (
            <button
              ref={cancelButton}
              type="button"
              onClick={cancelVoiceOver}
              className="ui-btn ui-btn--secondary min-h-11 min-w-11"
              data-voice-cancel
            >
              {phase === 'recording' ? 'Discard' : 'Cancel'}
            </button>
          )}
          {phase === 'recording' && (
            <button
              ref={stopButton}
              type="button"
              onClick={stopVoiceOver}
              className="ui-btn ui-btn--primary min-h-11 min-w-11 gap-2"
              data-voice-stop
            >
              <span aria-hidden className="inline-block size-3 rounded-[2px] bg-current" />
              Stop
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** A dot that beats while recording, the number while counting in; with words beside it, never alone. */
function TakeMark({ phase, count }: { phase: string; count: number }): React.JSX.Element {
  if (phase === 'countIn') {
    return (
      <span aria-hidden className="tabular flex size-11 shrink-0 items-center justify-center rounded-full border-2 border-edge-strong text-[20px] font-bold">
        {count}
      </span>
    );
  }
  return (
    <span aria-hidden className="flex size-11 shrink-0 items-center justify-center rounded-full border-2 border-edge-strong">
      <span
        className={`block size-4 rounded-full ${phase === 'recording' ? 'motion-safe:animate-pulse' : 'opacity-40'}`}
        style={{ background: 'var(--c-danger)' }}
      />
    </span>
  );
}

/**
 * "I'm wearing headphones: let me hear the design" (D-244). A real switch, 44
 * pixels tall, with its state in words as well as in its look; remembered on
 * this device.
 */
export function HeadphonesSwitch({ on }: { on: boolean }): React.JSX.Element {
  return (
    <div className="mt-3">
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-describedby="voice-headphones-why"
        data-voice-headphones
        onClick={() => { setHearDesignWhileRecording(!on); }}
        className="flex min-h-11 w-full items-center justify-between gap-3 rounded-md border border-edge bg-panel px-3 text-left text-[13px] hover:bg-panel-alt"
      >
        <span>I'm wearing headphones: let me hear the design</span>
        <span className="flex shrink-0 items-center gap-2 text-[12px] text-ink-muted">
          {on ? 'On' : 'Off'}
          <span
            aria-hidden
            className="grid h-5 w-9 items-center rounded-full px-0.5"
            style={{ background: on ? 'var(--c-accent)' : 'var(--c-edge-field)' }}
          >
            <span className={`block size-4 rounded-full bg-white shadow ${on ? 'translate-x-4' : ''}`} />
          </span>
        </span>
      </button>
      <p id="voice-headphones-why" className="mt-1 text-[12px] leading-[17px] text-ink-muted">{HEADPHONES_WHY}</p>
    </div>
  );
}
