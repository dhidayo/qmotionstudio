import { useEffect, useRef } from 'react';
import { NOT_OPENED, WRONG_KIND, openedTarget, takePending } from '@/messages/addToDesign';
import { attachmentKind } from '@/messages/attachmentRules';
import { IN_DESIGN_ADDED, IN_DESIGN_FAILED, attachmentFile, useInDesign } from '@/messages/inDesign';
import { useEditor } from '@/state/store';

/**
 * The other half of "Add to a design" (D-244): once the studio has opened the
 * design the person picked in the Inbox, the file they picked is fetched by
 * its id, with their own session, and added by Use in design's own path
 * (D-237): the same checks, one step to undo, the same messages.
 *
 * The note is read once and removed whatever happens, so reloading the
 * studio never adds the file a second time.
 */
export function PendingAttachment({ ready }: { readonly ready: boolean }): null {
  const inDesign = useInDesign();
  const done = useRef(false);
  useEffect(() => {
    if (!ready || inDesign === null || done.current) return;
    done.current = true;
    const pending = takePending();
    if (pending === null) return;
    const { showToast } = useEditor.getState();
    if (!openedTarget(pending.target, useEditor.getState().project)) {
      showToast(NOT_OPENED);
      return;
    }
    const kind = attachmentKind(pending.attachment.type);
    if (kind === null || !inDesign.accepts(kind)) {
      showToast(WRONG_KIND);
      return;
    }
    void (async () => {
      const file = await attachmentFile({ ...pending.attachment, bytes: 0 });
      const added = file !== null && await inDesign.add(file, kind);
      useEditor.getState().showToast(added ? IN_DESIGN_ADDED : IN_DESIGN_FAILED);
    })();
  }, [ready, inDesign]);
  return null;
}
