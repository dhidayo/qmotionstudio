import { useEffect, useId, useRef, useState } from 'react';
import { ASPECTS, type Aspect } from '@/core/types';
import type { Project } from '@/document/types';
import { kitPalette } from '@/brand/kit';
import { newDesignKit } from '@/brand/kitStore';
import { getTier } from '@/entitlements';
import { readWorkspace } from '@/state/workspace';
import { useDialogFocus } from '@/ui/shell/useDialogFocus';
import { askForDesigns } from './api';
import { fallbackPlans, validatePlans, type PlanContext } from './plan';
import { planToProject } from './planToProject';
import { brandSummary } from './change';
import { MAX_PROMPT_CHARS } from './prompt';
import { creditWords, resetDay, useAi } from './status';
import { VariationsPicker } from './VariationsPicker';
import { PrivacySectionLink } from '@/ui/shell/LegalLinks';

/**
 * "Describe your design" (D-230): a few words about what the person wants,
 * Image or Video and a shape; three designs come back as ordinary editable
 * projects from the studio's own templates, and the one picked opens.
 *
 * Sent to the AI service: the description, the mode and shape, the brand's
 * colours, fonts and handle, how many photos the person has (never the
 * photos) and their plan. The studio opens it from its menu; Home opens it
 * from its "What do you want to make?" box (D-241), with the words typed
 * there. `onOpen` saves and opens the picked design.
 */

const SHAPE_WORDS: Readonly<Record<Aspect, string>> = {
  '1:1': 'Square 1:1',
  '4:5': 'Portrait 4:5',
  '9:16': 'Story 9:16',
  '16:9': 'Wide 16:9',
  '4:3': 'Classic 4:3',
};

const EXAMPLE = 'A poster for my bakery’s new sourdough loaf, baked every Friday in Yaba. Warm and homely.';

type Made = { readonly projects: readonly Project[]; readonly fallback: boolean };

export function DescribeDesign({
  onClose,
  onOpen,
  photoIds,
  startAspect,
  startPrompt = '',
}: {
  readonly onClose: () => void;
  /** Saves and opens the design the person picked. */
  readonly onOpen: (project: Project) => Promise<void>;
  /** The person's own photos to deal into the designs. */
  readonly photoIds: readonly string[];
  readonly startAspect: Aspect;
  /** Words already typed on Home (D-241), to check and send from here. */
  readonly startPrompt?: string;
}): React.JSX.Element {
  const status = useAi((s) => s.status);
  const refresh = useAi((s) => s.refresh);
  const setCredits = useAi((s) => s.setCredits);
  const [prompt, setPrompt] = useState(startPrompt);
  const [mode, setMode] = useState<'image' | 'video'>('image');
  const [aspect, setAspect] = useState<Aspect>(startAspect);
  const [working, setWorking] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [made, setMade] = useState<Made | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const id = useId();
  useDialogFocus(box, { onEscape: () => { if (!working && opening === null) onClose(); } });

  useEffect(() => { void refresh(); }, [refresh]);

  const credits = status.enabled && status.signedIn ? status.credits : null;
  const cost = credits?.costs.design ?? 10;
  const enough = credits !== null && credits.remaining >= cost;
  const tooLong = prompt.length > MAX_PROMPT_CHARS;
  const canAsk = enough && !working && prompt.trim().length > 0 && !tooLong;

  const ask = async (): Promise<void> => {
    if (!canAsk) return;
    setWorking(true);
    setNote(null);
    const kit = newDesignKit();
    try {
      const answer = await askForDesigns({ prompt, mode, aspect, photoCount: photoIds.length, brand: brandSummary(kit) });
      if (answer.credits !== undefined) setCredits(answer.credits);
      if (!answer.ok) {
        setNote(answer.message);
        return;
      }
      const ctx: PlanContext = {
        tier: getTier(),
        mode,
        aspect,
        ownPhotos: photoIds.length,
        kit: kit === null ? null : { palette: kitPalette(kit), hasLogo: kit.logo !== null && kit.logo.mediaId !== null },
        workspace: readWorkspace(),
      };
      // Whatever came back is checked; nothing usable becomes the purpose's starting designs.
      let plans = answer.fallback ? [] : validatePlans({ variations: answer.variations }, ctx);
      const fallback = plans.length === 0;
      if (fallback) plans = fallbackPlans(ctx);
      const projects = await Promise.all(plans.map((plan) => planToProject(plan, { kit, photoIds })));
      setMade({ projects, fallback });
    } catch (error: unknown) {
      console.error('Making designs from a description failed.', error);
      setNote('Could not make the designs. Try again in a moment.');
    } finally {
      setWorking(false);
    }
  };

  const pick = async (project: Project): Promise<void> => {
    setOpening(project.id);
    try {
      await onOpen(project);
      onClose();
    } finally {
      setOpening(null);
    }
  };

  return (
    <div
      ref={box}
      role="dialog"
      aria-modal="true"
      aria-labelledby={`${id}-title`}
      data-describe-design
      className="scrim fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6"
      onClick={(event) => { if (event.target === event.currentTarget && !working && opening === null) onClose(); }}
    >
      <div className={`glass ui-dialog flex max-h-full ${made === null ? 'w-[520px]' : 'w-[880px]'} max-w-full flex-col`}>
        <div className="ui-dialog-head">
          <div className="min-w-0 flex-1">
            <h2 id={`${id}-title`} className="ui-dialog-title">{made === null ? 'Describe your design' : 'Pick a design'}</h2>
            <p className="ui-dialog-note">
              {made === null ? 'Say what it is for. You get three designs to choose from, each one you can change.' : 'Three designs from your description.'}
            </p>
          </div>
          <button type="button" onClick={onClose} disabled={working || opening !== null} aria-label="Close" className="ui-btn ui-btn--secondary pointer-coarse:ui-close">
            Cancel
          </button>
        </div>
        <div className="ui-dialog-body min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {made !== null ? (
            <VariationsPicker
              projects={made.projects}
              fallback={made.fallback}
              busy={opening}
              onPick={(project) => { void pick(project); }}
              onBack={() => { setMade(null); }}
            />
          ) : (
            <form onSubmit={(event) => { event.preventDefault(); void ask(); }} className="flex flex-col gap-3">
              <div>
                <label htmlFor={`${id}-prompt`} className="mb-1 block text-[11px] text-ink-muted">What is it for?</label>
                <textarea
                  id={`${id}-prompt`}
                  value={prompt}
                  rows={4}
                  maxLength={MAX_PROMPT_CHARS + 200}
                  placeholder={EXAMPLE}
                  onChange={(event) => { setPrompt(event.target.value); }}
                  aria-invalid={tooLong ? true : undefined}
                  aria-describedby={`${id}-privacy`}
                  disabled={working}
                  className="ui-field block w-full resize-y px-2.5 py-1.5 text-[13px] leading-snug"
                  data-ai-prompt
                />
                {tooLong && <p className="mt-1 text-[11.5px] text-danger">Keep it under {MAX_PROMPT_CHARS.toLocaleString('en-GB')} characters.</p>}
              </div>
              <fieldset className="m-0 border-0 p-0">
                <legend className="mb-1 text-[11px] text-ink-muted">Make</legend>
                <div role="group" aria-label="Make" className="ui-seg grid grid-cols-2">
                  {(['image', 'video'] as const).map((value) => (
                    <button key={value} type="button" aria-pressed={mode === value} onClick={() => { setMode(value); }} disabled={working}
                      className="ui-seg-opt min-h-7 px-2 py-1 text-[12px] pointer-coarse:min-h-10">
                      {value === 'image' ? 'Image' : 'Video'}
                    </button>
                  ))}
                </div>
              </fieldset>
              <fieldset className="m-0 border-0 p-0">
                <legend className="mb-1 text-[11px] text-ink-muted">Shape</legend>
                <div role="group" aria-label="Shape" className="ui-seg grid grid-cols-3 sm:grid-cols-5">
                  {ASPECTS.map((value) => (
                    <button key={value} type="button" aria-pressed={aspect === value} onClick={() => { setAspect(value); }} disabled={working}
                      className="ui-seg-opt min-h-7 truncate px-1.5 py-1 text-[11px] pointer-coarse:min-h-10">
                      {SHAPE_WORDS[value]}
                    </button>
                  ))}
                </div>
              </fieldset>
              <p id={`${id}-privacy`} className="m-0 rounded-md bg-sunk px-2.5 py-2 text-[11.5px] leading-snug text-ink-muted" data-ai-privacy>
                Your description, the shape, your brand’s colours, fonts and handle, and how many photos you have are sent to
                Anthropic, our AI provider, to make the designs. Your photos are not sent. Do not include personal details such as
                phone numbers, addresses or other people’s names. We keep only how many credits you use.{' '}
                <PrivacySectionLink section="ai-features" />.
              </p>
              {note !== null && <p role="alert" className="m-0 text-[12px] leading-snug text-danger" data-ai-note>{note}</p>}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="m-0 text-[11.5px] text-ink-muted" data-ai-credits>
                  {credits === null
                    ? (status.enabled && !status.signedIn ? 'Sign in to use AI design.' : 'Reading your credits…')
                    : <>Uses {creditWords(cost)} · {creditWords(credits.remaining)} left this month, more on {resetDay(credits.resetsAt)}</>}
                </p>
                <button type="submit" disabled={!canAsk} className="ui-btn ui-btn--primary pointer-coarse:min-h-11" data-ai-make>
                  {working ? 'Making designs…' : 'Make three designs'}
                </button>
              </div>
              {credits !== null && !enough && (
                <p className="m-0 text-[11.5px] text-ink-muted">You have used this month’s credits. They start again on {resetDay(credits.resetsAt)}.</p>
              )}
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

export default DescribeDesign;
