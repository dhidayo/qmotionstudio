import { useEffect, useId, useRef, useState } from 'react';
import { activeKit } from '@/brand/kitStore';
import type { Palette } from '@/core/types';
import { projectPhotos } from '@/document/select/media';
import type { Project } from '@/document/types';
import { getTier } from '@/entitlements';
import { useEditor } from '@/state/store';
import { readWorkspace } from '@/state/workspace';
import { loadTemplate } from '@/templates/registry';
import type { Template } from '@/templates/schema';
import { useDialogFocus } from '@/ui/shell/useDialogFocus';
import { askForChange, MAX_CHANGE_CHARS } from './api';
import { brandSummary, CHANGE_UNDO_LABEL, changeContext, checkBoth, describeDesign, designIds, matchScenes, newScenes, planChange } from './change';
import { loadPlanTemplates } from './planToProject';
import type { DesignPlan } from './schema';
import { creditWords, resetDay, useAi } from './status';
import { PrivacySectionLink } from '@/ui/shell/LegalLinks';

/**
 * "Change it by asking" (D-238): the person says what to change in the open
 * design; the AI returns the design's plan with that change, and the studio
 * makes the difference as one step that Undo takes back. A short list of
 * what changed follows, with Undo beside it.
 *
 * Sent to the AI service: the request, the design described as a plan (its
 * layouts, words, colours, fonts, music, length and caption), the brand's
 * colours, fonts and handle, and how many photos the person has. Never the
 * photos, videos, logo or recorded sounds.
 */

type Ready = {
  readonly project: Project;
  readonly plan: DesignPlan;
  readonly colours: Palette;
  readonly templates: ReadonlyMap<string, Template>;
};

type Stage =
  | { readonly kind: 'reading' }
  | { readonly kind: 'cannot'; readonly reason: string }
  | { readonly kind: 'asking'; readonly ready: Ready }
  | { readonly kind: 'done'; readonly changes: readonly string[]; readonly notes: readonly string[]; readonly applied: boolean; readonly undone: boolean };

const IMAGE_IDEAS = ['Warmer colours', 'Shorter words', 'A bolder headline'];
const VIDEO_IDEAS = ['Warmer colours', 'Shorter words', 'Add a scene about delivery', 'Make it 15 seconds'];

const MOVED_ON = 'The design changed while the AI was working, so nothing was changed. Try again.';

export function ChangeByAsking({ onClose }: { readonly onClose: () => void }): React.JSX.Element {
  const status = useAi((s) => s.status);
  const refresh = useAi((s) => s.refresh);
  const setCredits = useAi((s) => s.setCredits);
  const [stage, setStage] = useState<Stage>({ kind: 'reading' });
  const [round, setRound] = useState(0);
  const [request, setRequest] = useState('');
  const [working, setWorking] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  useDialogFocus(box, { onEscape: () => { if (!working) onClose(); } });

  useEffect(() => { void refresh(); }, [refresh]);

  // The open design read as a plan: its templates first, for the words a slot shows before any are typed.
  useEffect(() => {
    let cancelled = false;
    const project = useEditor.getState().project;
    setStage({ kind: 'reading' });
    Promise.all(designIds(project).map(async (templateId) => [templateId, await loadTemplate(templateId)] as const))
      .then((loaded) => {
        if (cancelled) return;
        const templates = new Map(loaded);
        const described = describeDesign(project, templates, activeKit());
        setStage(described.ok
          ? { kind: 'asking', ready: { project, plan: described.plan, colours: described.colours, templates } }
          : { kind: 'cannot', reason: described.reason });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        console.error('Reading the design for a change failed.', error);
        setStage({ kind: 'cannot', reason: 'Could not read this design. Try again in a moment.' });
      });
    return () => { cancelled = true; };
  }, [round]);

  useEffect(() => { if (stage.kind === 'asking') field.current?.focus(); }, [stage.kind]);

  const credits = status.enabled && status.signedIn ? status.credits : null;
  const cost = credits !== null && credits.costs.change > 0 ? credits.costs.change : 3;
  const enough = credits !== null && credits.remaining >= cost;
  const tooLong = request.length > MAX_CHANGE_CHARS;
  const ready = stage.kind === 'asking' ? stage.ready : null;
  const canAsk = ready !== null && enough && !working && request.trim().length > 0 && !tooLong;
  const video = ready !== null && ready.plan.mode === 'video';

  const ask = async (): Promise<void> => {
    if (!canAsk) return;
    setWorking(true);
    setNote(null);
    const kit = activeKit();
    const photoIds = projectPhotos(ready.project);
    try {
      const answer = await askForChange({ request, plan: ready.plan, colours: ready.colours, photoCount: photoIds.length, brand: brandSummary(kit) });
      if (answer.credits !== undefined) setCredits(answer.credits);
      if (!answer.ok) {
        setNote(answer.message);
        return;
      }
      const now = useEditor.getState().project;
      if (now !== ready.project) {
        setNote(MOVED_ON);
        return;
      }
      const ctx = changeContext(now, { tier: getTier(), kit, ownPhotos: photoIds.length, workspace: readWorkspace() });
      const { before, after } = checkBoth(ready.plan, answer.plan, ctx);
      const templates = new Map([...ready.templates, ...await loadPlanTemplates(after)]);
      const built = newScenes(now, before, after, matchScenes(before.scenes, after.scenes), templates, { kit, photoIds });
      const planned = planChange(now, before, after, built, templates, { kit });
      const editor = useEditor.getState();
      if (editor.project !== now) {
        setNote(MOVED_ON);
        return;
      }
      if (planned.action !== null) {
        editor.endInteraction();
        editor.dispatch(planned.action);
      }
      setStage({ kind: 'done', changes: planned.changes, notes: planned.notes, applied: planned.action !== null, undone: false });
    } catch (error: unknown) {
      console.error('Changing the design by asking failed.', error);
      setNote('We could not make that change. Nothing was changed.');
    } finally {
      setWorking(false);
    }
  };

  const undo = (): void => {
    if (stage.kind !== 'done') return;
    const editor = useEditor.getState();
    if (editor.undoLabel() === CHANGE_UNDO_LABEL) editor.undo();
    setStage({ ...stage, undone: true });
  };

  const again = (): void => {
    setRequest('');
    setNote(null);
    setRound((n) => n + 1);
  };

  const title = stage.kind !== 'done' ? 'Change it by asking' : !stage.applied ? 'Nothing changed' : stage.undone ? 'Change undone' : 'Changed';

  return (
    <div
      ref={box}
      role="dialog"
      aria-modal="true"
      aria-labelledby={`${id}-title`}
      data-change-by-asking
      className="scrim fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6"
      onClick={(event) => { if (event.target === event.currentTarget && !working) onClose(); }}
    >
      <div className="glass ui-dialog flex max-h-full w-[520px] max-w-full flex-col">
        <div className="ui-dialog-head">
          <div className="min-w-0 flex-1">
            <h2 id={`${id}-title`} className="ui-dialog-title">{title}</h2>
            <p className="ui-dialog-note">
              {stage.kind !== 'done'
                ? 'Say what to change. Everything else stays as it is, and you can undo it.'
                : !stage.applied
                  ? 'The AI kept the design as it was. Try saying it another way.'
                  : stage.undone ? 'Your design is back as it was.' : 'Here is what changed. Undo puts it all back.'}
            </p>
          </div>
          <button type="button" onClick={onClose} disabled={working} aria-label="Close" className="ui-btn ui-btn--secondary pointer-coarse:ui-close">
            {stage.kind === 'done' ? 'Close' : 'Cancel'}
          </button>
        </div>
        <div className="ui-dialog-body min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {stage.kind === 'reading' && <p className="m-0 text-[12.5px] text-ink-muted" role="status">Reading your design…</p>}

          {stage.kind === 'cannot' && (
            <div className="flex flex-col gap-3">
              <p className="m-0 text-[12.5px] leading-snug" data-ai-cannot>{stage.reason}</p>
              <p className="m-0 text-[11.5px] leading-snug text-ink-muted">
                Changing by asking works on designs made from the studio’s own layouts. Describe your design makes a new one that can.
              </p>
              <div className="flex justify-end">
                <button type="button" onClick={onClose} className="ui-btn ui-btn--primary pointer-coarse:min-h-11">Close</button>
              </div>
            </div>
          )}

          {stage.kind === 'asking' && (
            <form onSubmit={(event) => { event.preventDefault(); void ask(); }} className="flex flex-col gap-3">
              <div>
                <label htmlFor={`${id}-request`} className="mb-1 block text-[11px] text-ink-muted">What should change?</label>
                <textarea
                  ref={field}
                  id={`${id}-request`}
                  value={request}
                  rows={3}
                  maxLength={MAX_CHANGE_CHARS + 200}
                  placeholder={video ? 'For example: warmer colours, and add a scene about delivery' : 'For example: warmer colours and shorter words'}
                  onChange={(event) => { setRequest(event.target.value); }}
                  aria-invalid={tooLong ? true : undefined}
                  aria-describedby={`${id}-privacy`}
                  disabled={working}
                  className="ui-field block w-full resize-y px-2.5 py-1.5 text-[13px] leading-snug"
                  data-ai-request
                />
                {tooLong && <p className="mt-1 text-[11.5px] text-danger">Keep it under {MAX_CHANGE_CHARS.toLocaleString('en-GB')} characters.</p>}
              </div>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Ideas">
                {(video ? VIDEO_IDEAS : IMAGE_IDEAS).map((idea) => (
                  <button key={idea} type="button" disabled={working} onClick={() => { setRequest(idea); field.current?.focus(); }}
                    className="ui-btn ui-btn--secondary min-h-6 px-2 py-0.5 text-[11.5px] pointer-coarse:min-h-9">
                    {idea}
                  </button>
                ))}
              </div>
              <p id={`${id}-privacy`} className="m-0 rounded-md bg-sunk px-2.5 py-2 text-[11.5px] leading-snug text-ink-muted" data-ai-privacy>
                Your request and this design’s words, layouts, colours, fonts, music and caption are sent to Anthropic, our AI
                provider, to make the change, with your brand’s colours, fonts and handle and how many photos you have. Your photos,
                videos, logo and recordings are not sent. Do not include personal details such as phone numbers, addresses or other
                people’s names. We keep only how many credits you use.{' '}
                <PrivacySectionLink section="ai-features" />.
              </p>
              {note !== null && <p role="alert" className="m-0 text-[12px] leading-snug text-danger" data-ai-note>{note}</p>}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="m-0 text-[11.5px] text-ink-muted" data-ai-credits>
                  {credits === null
                    ? (status.enabled && !status.signedIn ? 'Sign in to use AI design.' : 'Reading your credits…')
                    : <>Uses {creditWords(cost)} · {creditWords(credits.remaining)} left this month, more on {resetDay(credits.resetsAt)}</>}
                </p>
                <button type="submit" disabled={!canAsk} className="ui-btn ui-btn--primary pointer-coarse:min-h-11" data-ai-change>
                  {working ? 'Changing…' : 'Change it'}
                </button>
              </div>
              {credits !== null && !enough && (
                <p className="m-0 text-[11.5px] text-ink-muted">You have used this month’s credits. They start again on {resetDay(credits.resetsAt)}.</p>
              )}
            </form>
          )}

          {stage.kind === 'done' && (
            <div className="flex flex-col gap-3">
              {stage.applied && (
                <ul className={`m-0 flex list-none flex-col gap-1 p-0 text-[12.5px] leading-snug ${stage.undone ? 'text-ink-muted line-through' : ''}`} data-ai-changes>
                  {stage.changes.map((change) => (
                    <li key={change} className="flex gap-2"><span aria-hidden="true" className="text-accent">•</span><span>{change}</span></li>
                  ))}
                </ul>
              )}
              {stage.notes.length > 0 && !stage.undone && (
                <ul className="m-0 flex list-none flex-col gap-1 rounded-md bg-sunk p-2.5 text-[11.5px] leading-snug text-ink-muted" data-ai-notes>
                  {stage.notes.map((n) => <li key={n}>{n}</li>)}
                </ul>
              )}
              <div className="flex flex-wrap items-center justify-end gap-2">
                {stage.applied && !stage.undone && (
                  <button type="button" onClick={undo} className="ui-btn ui-btn--secondary pointer-coarse:min-h-11" data-ai-undo>Undo</button>
                )}
                <button type="button" onClick={again} className="ui-btn ui-btn--secondary pointer-coarse:min-h-11">Ask for another change</button>
                <button type="button" onClick={onClose} className="ui-btn ui-btn--primary pointer-coarse:min-h-11">Done</button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default ChangeByAsking;
