import { useEffect, useState } from 'react';
import * as actions from '@/document/actions';
import type { Project } from '@/document/types';
import { newDesignKit } from '@/brand/kitStore';
import { useEditor } from '@/state/store';
import { MAX_CAPTION_TEXTS, askForCaption } from './api';
import { fitCaption } from './caption';
import { creditWords, useAi } from './status';

/**
 * "Write a caption" beside Export's caption box (D-230): the words on the
 * design go to the AI service and a caption with hashtags comes back into
 * the box, within the strictest limit of the design's platforms. One
 * credit; Undo puts back what was there. Nothing shows while AI is off.
 */

/** The words people see on the design, in scene order, each once. */
export function designWords(project: Project): string[] {
  const seen = new Set<string>();
  for (const scene of project.scenes) {
    for (const text of Object.values(scene.inputs.texts)) {
      const clean = text.replace(/\s+/g, ' ').trim();
      if (clean.length > 0) seen.add(clean);
    }
  }
  for (const overlay of project.overlays) {
    if (overlay.content.kind === 'text') {
      const clean = overlay.content.text.replace(/\s+/g, ' ').trim();
      if (clean.length > 0) seen.add(clean);
    }
  }
  return [...seen].slice(0, MAX_CAPTION_TEXTS);
}

export function WriteCaption(): React.JSX.Element | null {
  const status = useAi((s) => s.status);
  const refresh = useAi((s) => s.refresh);
  const setCredits = useAi((s) => s.setCredits);
  const [working, setWorking] = useState(false);

  useEffect(() => { void refresh(); }, [refresh]);

  if (!status.enabled || !status.features.caption) return null;
  const credits = status.signedIn ? status.credits : null;
  const cost = credits?.costs.caption ?? 1;
  const title = credits === null
    ? 'Sign in to write a caption with AI'
    : `Uses ${creditWords(cost)}. ${creditWords(credits.remaining)} left this month. The words on your design are sent to Anthropic, our AI provider.`;

  const write = async (): Promise<void> => {
    const { project, dispatch, showToast } = useEditor.getState();
    setWorking(true);
    try {
      const answer = await askForCaption({
        prompt: '',
        mode: project.mode === 'motionAd' ? 'video' : 'image',
        aspect: project.aspect,
        texts: designWords(project),
        handle: newDesignKit()?.handle ?? '',
      });
      if (answer.credits !== undefined) setCredits(answer.credits);
      if (!answer.ok) { showToast(answer.message); return; }
      const caption = fitCaption(answer.caption.caption, answer.caption.hashtags, project.aspect);
      if (caption.length === 0) { showToast('Could not write a caption this time. Try again.'); return; }
      dispatch(actions.setCaption(caption));
      showToast('Caption written. Change it as you like; Undo puts back what was there.');
    } finally {
      setWorking(false);
    }
  };

  return (
    <button
      type="button"
      onClick={() => { void write(); }}
      disabled={working || credits === null || credits.remaining < cost}
      title={title}
      className="ui-btn ui-btn--secondary ui-btn--sm ml-auto pointer-coarse:min-h-9"
      data-ai-caption
    >
      {working ? 'Writing…' : 'Write a caption'}
    </button>
  );
}
