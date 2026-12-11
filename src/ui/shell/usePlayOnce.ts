import { useEffect, useRef } from 'react';
import type { PreviewClock } from '@/core/time/clock';
import type { Project } from '@/document/types';
import { DEMO_TEMPLATE_ID, PLACEHOLDER_TEMPLATE_ID } from '@/document/defaults';
import { renderParams } from '@/dev/renderParams';
import { restMomentMs } from '@/templates/restMoment';
import { peekTemplate } from '@/templates/registry';

/**
 * Image plays once; Video loops (D-155).
 *
 * "For Design, I do not want the animation to keep playing on repeat. Play
 * once and stop is enough for user to see design of the templates selected."
 * In Image the clock stops at the end and rests on the picture moment
 * (`restMomentMs`), which is the frame Export → Image saves. Video keeps
 * looping: it is watched, not looked at.
 *
 * "When a template is selected on Image mode, let the auto-play stop on the
 * cue and not play all the way to the end. The user can always click play to
 * intentionally see how it runs to the end." So the play started here stops
 * on the picture moment itself (D-164); Play and Replay still run to the end.
 *
 * A new design, a reopened project or a switch to Image plays again from the
 * start — but only once its template has arrived. Templates load lazily
 * (D-029), and playing on a blank canvas would spend the one play on nothing.
 *
 * In Video, a newly picked design plays from its start (D-200): "when a new
 * design is selected, it practically makes sense that the selected template
 * starts to play from the start; instead of continuing to play from play
 * head." It keeps looping from there. Opening a project leaves the playhead
 * alone; only a pick in the project already open moves it.
 *
 * `?frozen=` stays where it was put, for the visual suite; `?thumb=` keeps
 * looping, because the library's hover loops are recorded from the preview.
 */
export function usePlayOnce(clock: PreviewClock, project: Project): void {
  const { frozenMs, thumbShortEdge } = renderParams();
  const image = project.mode === 'showcase' && thumbShortEdge === null;
  const templateId = project.scenes[0]?.templateId ?? '';
  // A number, so the effect below runs when the moment moves, not on every edit.
  const restMs = image ? restMomentMs(project) : null;

  useEffect(() => {
    clock.setLoop(!image);
    clock.setRest(restMs);
  }, [clock, image, restMs]);

  useEffect(() => {
    if (!image || frozenMs !== null || templateId === '') return;
    let handle = 0;
    const playWhenReady = (): void => {
      const drawable = templateId === DEMO_TEMPLATE_ID || templateId === PLACEHOLDER_TEMPLATE_ID || peekTemplate(templateId) !== null;
      if (!drawable) {
        handle = requestAnimationFrame(playWhenReady);
        return;
      }
      clock.pause();
      clock.seek(0);
      // Up to the picture moment and no further (D-164); Play shows the whole design.
      clock.play({ untilRest: true });
    };
    playWhenReady();
    return () => { cancelAnimationFrame(handle); };
  }, [clock, image, frozenMs, templateId, project.id]);

  const film = image ? null : (project.sourceAdTemplateId ?? null);
  const shown = useRef({ projectId: project.id, film });

  useEffect(() => {
    const before = shown.current;
    shown.current = { projectId: project.id, film };
    if (image || frozenMs !== null || film === null) return;
    // Another project, or the same design: the playhead is the person's.
    if (before.projectId !== project.id || before.film === film) return;
    let handle = 0;
    const playWhenReady = (): void => {
      if (templateId !== '' && peekTemplate(templateId) === null) {
        handle = requestAnimationFrame(playWhenReady);
        return;
      }
      clock.pause();
      clock.seek(0);
      clock.play();
    };
    playWhenReady();
    return () => { cancelAnimationFrame(handle); };
  }, [clock, image, frozenMs, film, templateId, project.id]);
}
