import { useId, useState } from 'react';
import { kitFromDesign, kitPalette, type BrandKit } from '@/brand/kit';
import { saveKit, setActiveKit, setStartWithKit } from '@/brand/kitStore';
import { PALETTE_ROLES } from '@/core/types';
import { fontLabel } from '@/fonts/registry';
import { useEditor } from '@/state/store';
import { useMediaRevision, useMediaStore } from '@/ui/media/MediaProvider';
import { useOverlays } from '@/ui/shell/overlays';
import { Section, Toggle } from '@/ui/inspector/controls';
import { applyKitToDesign, useBrandKits } from './useBrandKits';

const BUTTON = 'ui-btn ui-btn--sm flex-1 pointer-coarse:min-h-11';

/**
 * Brand kit, first in Style (D-196; it was D-134's My brand): the active kit
 * at a glance, put on the whole design in one tap, and the way into the
 * Brand kits window to make, change, import and export kits.
 */
export function BrandKitSection(): React.JSX.Element | null {
  const state = useBrandKits();
  const showToast = useEditor((s) => s.showToast);
  const look = useEditor((s) => s.project.scenes[s.selectedScene]?.inputs.look);
  const logo = useEditor((s) => s.project.scenes[s.selectedScene]?.inputs.logo);
  const scenes = useEditor((s) => s.project.scenes.length);
  const openKits = useOverlays((o) => o.setBrandKitsOpen);
  const store = useMediaStore();
  useMediaRevision();
  const [busy, setBusy] = useState(false);
  const selectId = useId();
  if (!look || !logo) return null;

  const kit = state.kits.find((k) => k.id === state.active) ?? null;

  const saveFromDesign = (): void => {
    const saved = saveKit(kitFromDesign(look.palette, logo.mediaId === null ? null : logo, 'My brand'));
    showToast(saved.logo === null
      ? 'Saved as your brand kit: these colours. Add a logo in Brand kits.'
      : 'Saved as your brand kit: these colours and your logo.');
  };

  const apply = (chosen: BrandKit): void => {
    setBusy(true);
    void applyKitToDesign(chosen, store)
      .then(showToast)
      .catch((error: unknown) => {
        console.error('Could not apply the brand kit.', error);
        showToast('Could not apply the brand kit. Try again.');
      })
      .finally(() => { setBusy(false); });
  };

  return (
    <Section title="Brand kit">
      <div data-brand-kit-section className="flex flex-col gap-2">
        {kit === null ? (
          <>
            <p className="text-[11px] leading-relaxed text-ink-muted">
              Save your logo, colours and fonts once, then put them on any design in one tap.
            </p>
            <div className="flex flex-wrap gap-1.5">
              <button type="button" onClick={saveFromDesign} className={`${BUTTON} ui-btn--primary`}>Save this design as a kit</button>
              <button type="button" onClick={() => { openKits(true); }} className={`${BUTTON} ui-btn--secondary`}>Brand kits…</button>
            </div>
          </>
        ) : (
          <>
            {state.kits.length > 1 && (
              <div className="flex items-center gap-2">
                <label htmlFor={selectId} className="text-[11px] text-ink-muted">Kit</label>
                <select
                  id={selectId}
                  value={kit.id}
                  onChange={(event) => { setActiveKit(event.target.value); }}
                  className="ui-field min-w-0 flex-1 px-2 py-1 text-[12px] pointer-coarse:min-h-11 pointer-coarse:text-[16px]"
                >
                  {state.kits.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
                </select>
              </div>
            )}
            <KitSummary kit={kit} logoUrl={kit.logo?.mediaId ? store.previewUrl(kit.logo.mediaId) : null} />
            <div className="flex flex-wrap gap-1.5">
              {/* Short visible label so it fits the side panel on one line; the
                  accessible name starts with the same word (WCAG 2.5.3). */}
              <button
                type="button"
                data-apply-kit
                disabled={busy}
                onClick={() => { apply(kit); }}
                aria-label={scenes > 1 ? `Apply brand kit to all ${scenes} scenes` : 'Apply brand kit to this design'}
                className={`${BUTTON} ui-btn--primary`}
              >
                {scenes > 1 ? `Apply to all ${scenes}` : 'Apply'}
              </button>
              <button type="button" onClick={() => { openKits(true); }} className={`${BUTTON} ui-btn--secondary`}>Edit kits…</button>
            </div>
            <Toggle label="Start new designs with this kit" checked={state.forNew} onChange={setStartWithKit} />
          </>
        )}
      </div>
    </Section>
  );
}

/** A kit at a glance: its colours as the design will wear them, its logo, its fonts. */
export function KitSummary({ kit, logoUrl }: { kit: BrandKit; logoUrl: string | null }): React.JSX.Element {
  const palette = kitPalette(kit);
  return (
    <div className="flex items-center gap-2" data-kit-summary={kit.id}>
      <span className="flex shrink-0 overflow-hidden rounded-md border border-edge" role="img" aria-label={`${kit.name} colours: ${kit.colours.join(', ')}`}>
        {PALETTE_ROLES.map((role) => <span key={role} className="block size-6" style={{ background: palette[role] }} />)}
      </span>
      {logoUrl !== null && (
        <img loading="lazy" decoding="async" src={logoUrl} alt={`${kit.name} logo`} className="size-8 shrink-0 rounded-md border border-edge object-contain" style={{ background: palette.bg }} />
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[12px] font-semibold">{kit.name}</span>
        <span className="block truncate text-[11px] text-ink-muted">{fontLabel(kit.fontHeadline)} · {fontLabel(kit.fontBody)}</span>
      </span>
    </div>
  );
}
