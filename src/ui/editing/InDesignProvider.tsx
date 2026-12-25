import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { InDesignContext, designAccepts, type InDesign } from '@/messages/inDesign';
import type { AttachmentKind } from '@/messages/attachmentRules';
import { useEditor } from '@/state/store';
import { useViewOnly, viewOnlyNow } from '@/ui/team/viewOnly';
import { useAddLayers, useMusicUpload } from '@/ui/timeline/useAddLayers';
import { useAddYourPhotos } from './useAddYourPhotos';

/**
 * The studio's "Use in design" (D-237), for the comments and the Inbox window
 * over it. Each kind goes the way it would from the device, with the same
 * checks and the same messages: a picture as + Photos (in place of a sample,
 * or on top where the design has no photo spots), a clip as + Video clip, a
 * sound as Upload your own sound or music. Each is one step to undo.
 */
export function InDesignProvider({ children }: { readonly children: ReactNode }): React.JSX.Element {
  const photos = useAddYourPhotos();
  const layers = useAddLayers();
  const music = useMusicUpload();
  const video = useEditor((s) => s.project.mode === 'motionAd');
  const viewOnly = useViewOnly();
  const customMedia = layers.canVideo;

  // The adders change every render; the value given out changes only with what the design takes.
  const adders = useRef({ photos: photos.addFiles, video: layers.addVideoFiles, sound: music.addFiles });
  useEffect(() => { adders.current = { photos: photos.addFiles, video: layers.addVideoFiles, sound: music.addFiles }; });

  const value = useMemo<InDesign>(() => ({
    accepts: (kind: AttachmentKind) => designAccepts(kind, { video, customMedia, viewOnly }),
    add: async (file: File, kind: AttachmentKind) => {
      if (viewOnlyNow()) return false;
      const before = useEditor.getState().project;
      const add = kind === 'image' ? adders.current.photos : kind === 'video' ? adders.current.video : adders.current.sound;
      await add([file]);
      // The design changed only if the file was read and placed; a failure leaves it as it was.
      return useEditor.getState().project !== before;
    },
  }), [video, customMedia, viewOnly]);

  return <InDesignContext.Provider value={value}>{children}</InDesignContext.Provider>;
}
