import { useEffect } from 'react';
import type { PreviewClock } from '@/core/time/clock';
import { useEditor } from '@/state/store';
import { arrangeSelection, deleteSelection, duplicateSelection, moveSelectedScene } from '@/ui/editing/commands';
import { useOverlays } from '@/ui/shell/overlays';
import { viewOnlyNow } from '@/ui/team/viewOnly';

/**
 * §13's keyboard map.
 *
 *   space        play/pause
 *   ⌘Z / ⌘⇧Z     undo / redo
 *   ← →          step one frame; with ⌥ and a scene's clip selected, move the scene (D-162)
 *   ⌘E           export
 *   ⌘S           no-op with a "saves automatically" note
 *   ⌫ / Delete   delete what is selected — a layer, an effect, the music, a
 *                scene picked on the timeline (D-104); undoable like the rest
 *   ⌘D           duplicate what is selected (D-107)
 *   ] / [        bring to front / send to back
 *   ?            the list of shortcuts
 *
 * On a team design this person cannot change (D-203), only the keys that
 * change nothing work: space, the arrows' frame steps, ⌘E, ⌘S and ?.
 *
 * Every binding is suppressed while a text field has focus. Arrow keys in
 * particular would otherwise scrub the timeline while someone is editing a
 * headline, which is the sort of thing that makes an editor feel hostile.
 */
const FRAME_MS = 1000 / 30;

export function useKeyboard(clock: PreviewClock, options: { onExport: () => void; onSaveNote: () => void }): void {
  const undo = useEditor((s) => s.undo);
  const redo = useEditor((s) => s.redo);
  const { onExport, onSaveNote } = options;

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      /*
       * Something closer to the key already handled it — the selection box
       * nudging its element with an arrow, say. Acting as well made every
       * nudge also step the playhead, so on an element with motion each press
       * edited a pose at a different moment.
       */
      if (event.defaultPrevented) return;

      const target = event.target;
      const typing =
        target instanceof HTMLElement &&
        (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

      const meta = event.metaKey || event.ctrlKey;
      // Read at the key press, so a design opened since still answers for itself.
      const viewOnly = viewOnlyNow();

      // ⌘Z still works while typing — the browser's own field-level undo is
      // less useful here than the document's, and people expect one ⌘Z.
      if (meta && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (viewOnly) return;
        if (event.shiftKey) redo();
        else undo();
        return;
      }

      if (meta && event.key.toLowerCase() === 'e') {
        event.preventDefault();
        onExport();
        return;
      }

      if (meta && event.key.toLowerCase() === 's') {
        event.preventDefault();
        onSaveNote();
        return;
      }

      if (typing) return;
      // A dialog or menu in front owns its own keys.
      const covered = document.querySelector('[role="dialog"], [data-context-menu]') !== null;

      if (meta && event.key.toLowerCase() === 'd') {
        // Never the browser's "bookmark this page".
        event.preventDefault();
        if (!covered && !viewOnly) duplicateSelection();
        return;
      }

      if (!meta && !covered && !viewOnly && (event.key === ']' || event.key === '[')) {
        if (arrangeSelection(event.key === ']' ? 'front' : 'back')) event.preventDefault();
        return;
      }

      if (event.key === '?' && !covered) {
        event.preventDefault();
        useOverlays.getState().setShortcutsOpen(true);
        return;
      }

      if ((event.key === 'Delete' || event.key === 'Backspace') && !meta) {
        if (covered || viewOnly) return;
        if (deleteSelection()) event.preventDefault();
        return;
      }

      if (event.code === 'Space') {
        event.preventDefault();
        if (clock.playing) clock.pause();
        else clock.play();
        return;
      }

      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        // ⌥ with a scene's clip selected moves the scene, as its menu's Move earlier / later (D-162).
        if (event.altKey && !covered && !viewOnly && moveSelectedScene(event.key === 'ArrowRight' ? 1 : -1)) {
          event.preventDefault();
          return;
        }
        event.preventDefault();
        clock.pause();
        clock.seek(clock.timeMs + (event.key === 'ArrowRight' ? FRAME_MS : -FRAME_MS));
      }
    };

    addEventListener('keydown', onKey);
    return () => { removeEventListener('keydown', onKey); };
  }, [clock, undo, redo, onExport, onSaveNote]);
}
