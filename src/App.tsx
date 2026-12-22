import { AppShell } from '@/ui/shell/AppShell';
import { DurationUpsell } from '@/ui/shell/DurationUpsell';
import { useShownLayout, WIDE_TOP_BAR } from '@/ui/shell/layouts';
import { BootScreen } from '@/ui/shell/BootScreen';
import { PartBoundary } from '@/ui/shell/Boundaries';
import { Suspense, useMemo } from 'react';
import { MediaStore } from '@/media/store';
import { MediaProvider } from '@/ui/media/MediaProvider';
import { LegalLinks } from '@/ui/shell/LegalLinks';
import { MovedBanner } from '@/ui/moved/MovedBanner';

export default function App(): React.JSX.Element {
  // A phone has its own top bar and its own one-line notice (D-109), and its own chunk (D-173).
  const layout = useShownLayout();
  const phone = layout === 'phone';
  // The editor's photos, videos and sounds, for the editor and for the top
  // bar's menu alike (D-141).
  const media = useMemo(() => new MediaStore(), []);
  return (
    <MediaProvider store={media}>
    {/*
      * Until this device's layout has arrived, the start-up screen the page
      * opened with stays (D-112, D-173): the editor appears whole, as it did
      * when it was all one script, never a top bar first and its panels after.
      * A layout that did not download says so, with Reload (D-171).
      */}
    <PartBoundary whole>
    <Suspense fallback={<BootScreen />}>
    <div className="flex h-full flex-col">
      {!phone && <WIDE_TOP_BAR.Component />}
      {/* Under the top bar on a computer; the phone's is under its own (PhoneLayout). D-233. */}
      {!phone && <MovedBanner />}
      <DurationUpsell />
      <AppShell media={media} layout={layout} />
      {/*
        * A test release is open to anyone with the link, so it says what it is,
        * and links the terms that explain it and the other legal pages (D-194).
        * Muted rather than faint, so it clears 4.5:1 like every other word.
        */}
      {!phone && <footer
        data-disclaimer
        className="shrink-0 border-t border-edge bg-panel px-3 py-1 text-center text-[11px] text-ink-muted"
      >
        In development: features may change and work can be lost, so export what you want to keep. Use it at your own
        risk, as our <LegalLinks only={['terms']} /> explain. Your photos stay on your device.{' '}
        <LegalLinks only={['privacy', 'cookies', 'accessibility']} />
      </footer>}
    </div>
    </Suspense>
    </PartBoundary>
    </MediaProvider>
  );
}
