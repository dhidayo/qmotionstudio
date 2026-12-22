import { useRef, useState } from 'react';
import { PROJECT_FILE_EXTENSIONS } from '@/persist/projectFile';
import { isAppleTouch } from '@/ui/shell/platform';
import { designHref } from '@/home/designs';
import { openDesignFile } from '@/home/openDesignFile';

/**
 * "Open a design file" (D-213), wherever the shell's Create is (D-229): a
 * hidden file picker, read on this device, then the design opens in the
 * studio by its address. A file that cannot be read is said, not swallowed.
 */
export function useDesignFile(): { readonly pick: () => void; readonly busy: boolean; readonly problem: string | null; readonly input: React.JSX.Element } {
  const picker = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const open = (chosen: File): void => {
    setBusy(true);
    setProblem(null);
    void openDesignFile(chosen)
      .then(({ id }) => { location.assign(designHref(id)); })
      .catch((error: unknown) => {
        console.error('Could not open the design file.', error);
        setProblem(error instanceof Error && error.message !== '' ? error.message : 'Could not open that file.');
        setBusy(false);
      });
  };
  return {
    pick: () => { picker.current?.click(); },
    busy,
    problem,
    input: (
      <input
        ref={picker}
        type="file"
        hidden
        // iPhones and iPads grey out a file whose extension they do not know, so every file can be picked there; the reader refuses anything else.
        accept={isAppleTouch() ? undefined : `${PROJECT_FILE_EXTENSIONS.join(',')},application/zip`}
        aria-label="Open design file"
        data-home-file-input
        onChange={(event) => {
          const chosen = event.target.files?.[0];
          if (chosen) open(chosen);
          event.target.value = '';
        }}
      />
    ),
  };
}
