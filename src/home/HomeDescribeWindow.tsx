import { useMemo } from 'react';
import type { Project } from '@/document/types';
import { MediaStore } from '@/media/store';
import { MediaProvider } from '@/ui/media/MediaProvider';
import { DescribeDesign } from '@/ai/DescribeDesign';

/**
 * The studio's Describe your design window (D-230) on Home (D-241), fetched
 * the first time the box is used. Home has no editor, so the window gets a
 * media store of its own here, for drawing the three pictures.
 */
export function HomeDescribeWindow(props: {
  readonly onClose: () => void;
  readonly onOpen: (project: Project) => Promise<void>;
  readonly startPrompt: string;
}): React.JSX.Element {
  const media = useMemo(() => new MediaStore(), []);
  return (
    <MediaProvider store={media}>
      <DescribeDesign {...props} photoIds={[]} startAspect="1:1" />
    </MediaProvider>
  );
}

export default HomeDescribeWindow;
