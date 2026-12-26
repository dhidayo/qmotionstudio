import { clipDurationMs, dbToGain } from '@/core/audio/envelope';
import { clockText } from '@/core/audio/voiceTake';
import * as actions from '@/document/actions';
import type { AudioClip } from '@/document/types';
import { totalDurationMs } from '@/document/select/timeline';
import { useEditor } from '@/state/store';
import { recordVoiceOver } from '@/ui/audio/voiceOver';
import { HEADPHONES_WHY, setHearDesignWhileRecording, useHearDesignWhileRecording } from '@/ui/audio/headphones';
import { undoHint } from '@/ui/editing/commands';
import { Icon } from '@/ui/mobile/Icon';
import { EmptyNote, Row, Section, Slider, Toggle } from './controls';

/**
 * A voice-over take, selected (D-240): its level, whether the music is
 * lowered under it, Re-record and Delete. Where it starts can be set here as
 * well as by dragging it on the timeline (WCAG 2.5.7, as for music).
 *
 * Fewer controls than music on purpose: a take is what was said, where it
 * was said, so it has no loop, section or long fades to set.
 */
export function VoicePanel({ clip }: { clip: AudioClip }): React.JSX.Element {
  const dispatch = useEditor((s) => s.dispatch);
  const selectAudio = useEditor((s) => s.selectAudio);
  const showToast = useEditor((s) => s.showToast);
  const videoMs = useEditor((s) => totalDurationMs(s.project));
  const { id } = clip;
  const length = clipDurationMs(clip);
  const ducks = clip.duck !== false;
  const headphones = useHearDesignWhileRecording();
  const overruns = clip.startMs + length > videoMs + 1;

  return (
    <>
      <div className="mb-3 flex items-center gap-2">
        <button
          type="button"
          onClick={() => { selectAudio(null); }}
          className="rounded-md border border-edge px-2 py-1 text-[11px] text-ink-muted hover:bg-panel-alt"
        >
          ← Scene
        </button>
        <span className="truncate text-[12px] font-semibold">Voice-over</span>
      </div>

      <Section title="Take">
        <p className="tabular text-[12px]" data-voice-summary>
          From {clockText(clip.startMs)} · {(length / 1000).toFixed(1)}s
        </p>
        {overruns && (
          <EmptyNote>The video is now shorter than this take. Everything after {clockText(videoMs)} is cut from the export.</EmptyNote>
        )}
        <div className="mt-2">
          <Slider
            value={Math.round(clip.startMs / 100) / 10}
            min={0}
            max={Math.max(1, Math.ceil(videoMs / 1000))}
            step={0.1}
            onChange={(seconds) => { dispatch(actions.setAudioStart(id, seconds * 1000)); }}
            label="Starts at"
            suffix="s"
          />
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          <button
            type="button"
            data-voice-rerecord
            onClick={() => { recordVoiceOver(id); }}
            className="ui-btn ui-btn--secondary min-h-11 gap-1.5"
            title="Record this take again, from the same place"
          >
            <Icon name="mic" size={16} /> Re-record
          </button>
          <button
            type="button"
            data-voice-delete
            onClick={() => {
              dispatch(actions.removeAudio(id, 'Delete voice-over'));
              selectAudio(null);
              showToast(`Deleted the voice-over. ${undoHint()}`);
            }}
            className="ui-btn ui-btn--secondary min-h-11 gap-1.5 text-danger"
          >
            <Icon name="trash" size={16} /> Delete voice-over
          </button>
        </div>
      </Section>

      <Section title="Level">
        <Slider
          value={clip.gainDb}
          min={-40}
          max={12}
          step={1}
          onChange={(gainDb) => { dispatch(actions.setAudioGain(id, gainDb)); }}
          label="Volume"
          suffix=" dB"
        />
        <Row label="Effective gain" hint={`${(dbToGain(clip.gainDb) * 100).toFixed(0)}%`}>
          <span className="sr-only">{`${(dbToGain(clip.gainDb) * 100).toFixed(0)} percent`}</span>
        </Row>
      </Section>

      <Section title="Music under the voice">
        <Toggle
          checked={ducks}
          onChange={(on) => { dispatch(actions.setVoiceDuck(id, on)); }}
          label="Lower other sounds while I speak"
        />
        <EmptyNote>
          {ducks
            ? 'The music and other sounds go quieter for the length of this take, and come back after it, in the preview and the export.'
            : 'The music and other sounds stay at their own level under this take.'}
        </EmptyNote>
      </Section>

      <Section title="While recording">
        <Toggle
          checked={headphones}
          onChange={setHearDesignWhileRecording}
          label="I'm wearing headphones: let me hear the design"
        />
        <EmptyNote>{HEADPHONES_WHY}</EmptyNote>
      </Section>
    </>
  );
}
