import { lazy, Suspense, useEffect, useId, useRef, useState } from 'react';
import type { AiCredits, AiStatus } from '@/ai/api';
import { creditWords, useAi } from '@/ai/status';
import { openMadeDesign } from './openMadeDesign';
import type { HomeDescribeWindow } from './HomeDescribeWindow';

/**
 * "What do you want to make?" on Home (D-241): a box above the Create tiles
 * for "Describe your design" (D-230). Shown only to a signed-in person while
 * AI is on; otherwise Home draws nothing new and never asks the AI service.
 *
 * Pressing the button opens the studio's own Describe window with the words
 * typed here, so the credits, the privacy note, the Image or Video choice and
 * the shapes are all seen before anything is sent. The window, and the
 * template catalogue it carries, are fetched only when the box is first used
 * (focused, an example pressed or the button pressed), never on Home's first
 * load. The picked design is saved to this device and opens in the studio.
 */

const loadDescribe = (): Promise<{ readonly default: typeof HomeDescribeWindow }> => import('./HomeDescribeWindow');
const DescribeWindow = lazy(loadDescribe);

export const EXAMPLES = ['A Friday bread offer', 'Our new opening hours', 'A birthday wish for a customer'] as const;

/** The credits to show the box with, or null when Home shows nothing new. */
export function describeCredits(signedIn: boolean, status: AiStatus): AiCredits | null {
  return signedIn && status.enabled && status.signedIn && status.features.design ? status.credits : null;
}

export function HomeDescribe({ signedIn }: { readonly signedIn: boolean }): React.JSX.Element | null {
  const status = useAi((s) => s.status);
  const refresh = useAi((s) => s.refresh);
  // Asked only once someone is signed in: a signed-out Home makes no AI request at all.
  useEffect(() => { if (signedIn) void refresh(); }, [signedIn, refresh]);
  const credits = describeCredits(signedIn, status);
  return credits === null ? null : <DescribeBox credits={credits} />;
}

export function DescribeBox({ credits }: { readonly credits: AiCredits }): React.JSX.Element {
  const [words, setWords] = useState('');
  const [open, setOpen] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const warmed = useRef(false);
  const id = useId();

  const warm = (): void => {
    if (warmed.current) return;
    warmed.current = true;
    void loadDescribe().catch(() => { warmed.current = false; });
  };
  const example = (text: string): void => {
    warm();
    setWords(text);
    field.current?.focus();
  };
  const cost = credits.costs.design;

  return (
    <section className="dash-ask" aria-labelledby={`${id}-title`} data-home-describe>
      <h2 id={`${id}-title`} className="dash-ask-title">What do you want to make?</h2>
      <form
        className="dash-ask-row"
        onSubmit={(event) => { event.preventDefault(); warm(); setOpen(true); }}
      >
        <label htmlFor={`${id}-words`} className="sr-only">Describe your design</label>
        <input
          ref={field}
          id={`${id}-words`}
          type="text"
          value={words}
          autoComplete="off"
          enterKeyHint="go"
          placeholder="Say what it is for, in a few words"
          aria-describedby={`${id}-hint`}
          onFocus={warm}
          onChange={(event) => { setWords(event.target.value); }}
          className="dash-ask-field"
          data-home-describe-field
        />
        <button type="submit" className="ui-btn ui-btn--primary dash-btn dash-ask-go" data-home-describe-go>Describe your design</button>
      </form>
      <div className="dash-ask-foot">
        <ul className="dash-ask-examples" aria-label="Examples">
          {EXAMPLES.map((text) => (
            <li key={text}>
              <button type="button" className="dash-ask-example" onClick={() => { example(text); }} data-home-describe-example>{text}</button>
            </li>
          ))}
        </ul>
        <p id={`${id}-hint`} className="dash-ask-hint" data-home-describe-hint>
          Three designs to choose from · uses {creditWords(cost)} of your {creditWords(credits.remaining)}
        </p>
      </div>
      {open && (
        <Suspense fallback={null}>
          <DescribeWindow
            onClose={() => { setOpen(false); field.current?.focus(); }}
            onOpen={(project) => openMadeDesign(project)}
            startPrompt={words.trim()}
          />
        </Suspense>
      )}
    </section>
  );
}
