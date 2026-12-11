import { useCallback, useId, useRef, useState } from 'react';
import {
  KIT_FONTS, MAX_KIT_COLOURS, MAX_KIT_HANDLE, MAX_KIT_NAME,
  contrast, derivePalette, emptyKit, kitFromDesign, kitPalette, recolour, removeColour, type BrandKit,
} from '@/brand/kit';
import { canAddKit, deleteKit, readKits, saveKit, setActiveKit, setStartWithKit } from '@/brand/kitStore';
import { KIT_FILE_ACCEPT, kitFileName, readKitFile, writeKitFile } from '@/brand/kitFile';
import { PALETTE_ROLES, type PaletteRole } from '@/core/types';
import { DEFAULT_LOGO } from '@/document/defaults';
import { TIER_SWITCHABLE, PRO_BRAND_KITS, setTier, useEntitlements } from '@/entitlements';
import { downloadBlob } from '@/export';
import { familyOf, fontLabel } from '@/fonts/registry';
import { readMedia, writeMedia } from '@/persist/db';
import { restoreMedia, storable } from '@/persist/media';
import { useEditor } from '@/state/store';
import { useMediaRevision, useMediaStore } from '@/ui/media/MediaProvider';
import { PHOTO_ACCEPT_ATTRIBUTE, useUpload } from '@/ui/media/useUpload';
import { Icon } from '@/ui/mobile/Icon';
import { Toggle } from '@/ui/inspector/controls';
import { useDialogFocus } from '@/ui/shell/useDialogFocus';
import { useOverlays } from '@/ui/shell/overlays';
import { applyKitToDesign, useBrandKits } from './useBrandKits';

/** What each colour paints, in the Style tab's words (D-126). */
const ROLE_LABELS: Record<PaletteRole, string> = {
  bg: 'Background',
  surface: 'Cards and panels',
  ink: 'Text',
  inkMuted: 'Secondary text',
  accent: 'Accent',
};

/** What + Add colour starts with, before the person picks their own. */
const SPARE_COLOURS = ['#2b6cb0', '#e8b04b', '#2f855a', '#c53030', '#6b46c1', '#718096'];

const FIELD = 'ui-field w-full px-2.5 py-1.5 text-[13px] pointer-coarse:min-h-11 pointer-coarse:text-[16px]';
const SMALL = 'ui-btn ui-btn--sm pointer-coarse:min-h-11';

/**
 * Brand kits (D-196): the window where kits are made, changed, moved between
 * devices and put on the design. A sheet from the bottom on a phone, a window
 * in the middle on a computer — the shared picker (D-178). Every change is
 * kept as it is made, as the rest of the studio's are.
 */
export function BrandKitDialog(): React.JSX.Element {
  const close = useCallback((): void => { useOverlays.getState().setBrandKitsOpen(false); }, []);
  const state = useBrandKits();
  const { tier, limits } = useEntitlements();
  const showToast = useEditor((s) => s.showToast);
  const look = useEditor((s) => s.project.scenes[s.selectedScene]?.inputs.look);
  const designLogo = useEditor((s) => s.project.scenes[s.selectedScene]?.inputs.logo);
  const scenes = useEditor((s) => s.project.scenes.length);
  const store = useMediaStore();
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const importInput = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  useDialogFocus(box, { onEscape: close });

  const kit = state.kits.find((k) => k.id === state.active) ?? null;
  const roomForAnother = canAddKit(state.kits.length, limits.maxBrandKits);

  /** One more kit, if the plan keeps one more; says why not otherwise (§12). */
  const add = (make: () => BrandKit): void => {
    if (!canAddKit(readKits().kits.length, limits.maxBrandKits)) {
      setMessage(`Free keeps one brand kit. Pro keeps up to ${PRO_BRAND_KITS}.`);
      return;
    }
    setMessage(null);
    saveKit(make());
  };

  const fromDesign = (): void => {
    if (!look) return;
    add(() => kitFromDesign(look.palette, designLogo?.mediaId ? designLogo : null, 'My brand'));
  };

  const importFile = (file: File): void => {
    if (!canAddKit(readKits().kits.length, limits.maxBrandKits)) {
      setMessage(`Free keeps one brand kit. Pro keeps up to ${PRO_BRAND_KITS}. Delete this one to import another.`);
      return;
    }
    setBusy(true);
    void (async () => {
      try {
        const { kit: read, logo } = await readKitFile(file);
        let imported = read;
        if (logo !== null) {
          const id = `upload:brand-${Date.now().toString(36)}`;
          await writeMedia({ id, kind: 'image', name: logo.name, blob: logo.blob });
          const { missing } = await restoreMedia(store, [id]);
          imported = { ...read, logo: missing.length > 0 ? null : { ...(read.logo ?? DEFAULT_LOGO), mediaId: id } };
        }
        saveKit(imported);
        setMessage(null);
        showToast(`Imported “${imported.name}”.`);
      } catch (error: unknown) {
        setMessage(error instanceof Error ? error.message : 'That file could not be read.');
      } finally {
        setBusy(false);
      }
    })();
  };

  const exportKit = (chosen: BrandKit): void => {
    setBusy(true);
    void (async () => {
      try {
        const id = chosen.logo?.mediaId ?? null;
        const entry = id === null ? null : store.get(id) ?? (await readMedia(id));
        const blob = await writeKitFile(chosen, entry ? { name: entry.name, blob: entry.blob } : null);
        const name = kitFileName(chosen.name);
        downloadBlob(blob, name);
        showToast(`Saved ${name} — import it in Brand kits on any device.`);
      } catch (error: unknown) {
        setMessage(error instanceof Error ? error.message : 'The kit could not be saved as a file.');
      } finally {
        setBusy(false);
      }
    })();
  };

  const apply = (chosen: BrandKit): void => {
    setBusy(true);
    void applyKitToDesign(chosen, store)
      .then((said) => { showToast(said); close(); })
      .catch((error: unknown) => {
        console.error('Could not apply the brand kit.', error);
        setMessage('Could not apply the brand kit. Try again.');
      })
      .finally(() => { setBusy(false); });
  };

  return (
    <div
      ref={box}
      role="dialog"
      aria-modal="true"
      aria-labelledby="brand-kits-title"
      data-brand-kits
      className="scrim fixed inset-0 z-50 flex flex-col justify-end sm:items-center sm:justify-center sm:p-4"
      onClick={(event) => { if (event.target === event.currentTarget) close(); }}
    >
      <div className="glass ui-dialog ui-picker sm:w-[640px]">
        <div className="ui-dialog-head">
          <div className="min-w-0 flex-1">
            <h2 id="brand-kits-title" className="ui-dialog-title">Brand kits</h2>
            <p className="ui-dialog-note">Your logo, colours and fonts, saved on this device and put on any design in one tap.</p>
          </div>
          <button type="button" onClick={close} aria-label="Close brand kits" className="ui-iconbtn size-9 shrink-0 rounded-full bg-sunk pointer-coarse:ui-close">
            <Icon name="close" size={18} />
          </button>
        </div>

        {state.kits.length > 0 && (
          <div className="ui-dialog-bar flex items-center gap-1.5 overflow-x-auto px-5 pb-3" role="group" aria-label="Your kits">
            {state.kits.map((k) => (
              <button
                key={k.id}
                type="button"
                aria-pressed={k.id === state.active}
                onClick={() => { setActiveKit(k.id); setMessage(null); }}
                className={`ui-chip ui-chip--pick shrink-0 px-3 ${k.id === state.active ? 'chip-on' : ''}`}
              >
                {k.name}
              </button>
            ))}
            <button
              type="button"
              data-new-kit
              onClick={() => { add(() => emptyKit(`Brand ${readKits().kits.length + 1}`)); }}
              className="ui-chip ui-chip--pick shrink-0 px-3"
              aria-describedby={roomForAnother ? undefined : 'brand-kit-plan'}
            >
              + New kit
            </button>
            <span id="brand-kit-plan" className="shrink-0 text-[11px] text-ink-muted">
              {state.kits.length} of {limits.maxBrandKits} {tier === 'free' ? 'on Free' : 'on Pro'}
            </span>
          </div>
        )}

        <div className="ui-dialog-body min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {message !== null && (
            <div role="alert" className="mb-3 flex flex-wrap items-center gap-2 rounded-md bg-pro-soft px-3 py-2 text-[12px] text-pro" data-kit-message>
              <span className="flex-1">{message}</span>
              {TIER_SWITCHABLE && tier === 'free' && message.includes('Pro') && (
                <button type="button" onClick={() => { setTier('pro'); setMessage(null); }} className={`${SMALL} ui-btn--secondary`} title="Development toggle — v1 has no payments (§12).">
                  Go Pro
                </button>
              )}
            </div>
          )}
          {kit === null ? (
            <div className="ui-empty flex flex-col items-center gap-3 py-6 text-center" data-kits-empty>
              <p className="text-[13px]">No brand kit yet.</p>
              <p className="max-w-sm text-[12px] text-ink-muted">Make one from scratch, start from the colours and logo of the design you are on, or import a kit file from another device.</p>
              <div className="flex flex-wrap justify-center gap-2">
                <button type="button" onClick={() => { add(() => emptyKit()); }} className={`${SMALL} ui-btn--primary`}>Create a kit</button>
                <button type="button" onClick={fromDesign} className={`${SMALL} ui-btn--secondary`}>Start from this design</button>
                <button type="button" onClick={() => { importInput.current?.click(); }} disabled={busy} className={`${SMALL} ui-btn--secondary`}>Import a kit file…</button>
              </div>
            </div>
          ) : (
            <KitEditor key={kit.id} kit={kit} forNew={state.forNew} />
          )}
        </div>

        {kit !== null && (
          <div className="ui-dialog-foot flex flex-wrap gap-2 border-t border-edge px-5 py-3.5">
            <button type="button" onClick={() => { importInput.current?.click(); }} disabled={busy} className="ui-btn ui-btn--secondary">Import…</button>
            <button type="button" onClick={() => { exportKit(kit); }} disabled={busy} className="ui-btn ui-btn--secondary">Save as file</button>
            <button type="button" data-apply-kit onClick={() => { apply(kit); }} disabled={busy} className="ui-btn ui-btn--primary sm:ml-auto">
              {scenes > 1 ? `Apply to all ${scenes} scenes` : 'Apply to this design'}
            </button>
          </div>
        )}
        <input
          ref={importInput}
          type="file"
          accept={KIT_FILE_ACCEPT}
          hidden
          aria-label="Import a brand kit file"
          data-import-kit
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) importFile(file);
          }}
        />
      </div>
    </div>
  );
}

/** One kit's settings, each kept as soon as it changes. */
function KitEditor({ kit, forNew }: { kit: BrandKit; forNew: boolean }): React.JSX.Element {
  const store = useMediaStore();
  useMediaRevision();
  const showToast = useEditor((s) => s.showToast);
  const [name, setName] = useState(kit.name);
  const [confirming, setConfirming] = useState(false);
  const logoInput = useRef<HTMLInputElement>(null);
  const ids = { name: useId(), handle: useId(), headline: useId(), body: useId() };
  const latest = (): BrandKit => readKits().kits.find((k) => k.id === kit.id) ?? kit;
  const change = (next: Partial<BrandKit>): void => { saveKit({ ...latest(), ...next }); };

  const onAdded = useCallback((mediaIds: string[]) => {
    const id = mediaIds[0];
    const entry = id === undefined ? undefined : store.get(id);
    if (!id || !entry) return;
    // Kept on disk now, not only when the design next autosaves: the kit may outlive it.
    void writeMedia(storable(entry)).catch((error: unknown) => { console.error('Could not keep the logo.', error); });
    const current = readKits().kits.find((k) => k.id === kit.id) ?? kit;
    saveKit({ ...current, logo: { ...(current.logo ?? DEFAULT_LOGO), mediaId: id } });
  }, [store, kit]);
  const { state: upload, addFiles } = useUpload(store, onAdded, { artboardLongestEdge: 1920 });

  const palette = kitPalette(kit);
  const derived = derivePalette(kit.colours);
  const logoUrl = kit.logo?.mediaId ? store.previewUrl(kit.logo.mediaId) : null;
  const readable = contrast(palette.ink, palette.bg) >= 4.5;

  return (
    <div className="flex flex-col gap-5" data-kit-editor={kit.id}>
      <div>
        <label htmlFor={ids.name} className="ui-overline mb-1.5 block">Name</label>
        <input
          id={ids.name}
          type="text"
          value={name}
          maxLength={MAX_KIT_NAME}
          onChange={(event) => {
            setName(event.target.value);
            if (event.target.value.trim().length > 0) change({ name: event.target.value.trim() });
          }}
          onBlur={() => { if (name.trim().length === 0) setName(latest().name); }}
          className={FIELD}
        />
      </div>

      <div>
        <h3 className="ui-overline mb-1.5">Logo</h3>
        <div className="flex flex-wrap items-center gap-2">
          <span className="grid size-16 shrink-0 place-items-center rounded-md border border-edge" style={{ background: palette.bg }}>
            {logoUrl === null
              ? <span className="text-[11px]" style={{ color: palette.ink }}>No logo</span>
              : <img src={logoUrl} alt={`${kit.name} logo`} className="max-h-14 max-w-14 object-contain" />}
          </span>
          <button type="button" onClick={() => { logoInput.current?.click(); }} disabled={upload.busy} className={`${SMALL} ui-btn--secondary`}>
            {upload.busy ? 'Reading…' : logoUrl === null ? 'Add a logo…' : 'Replace logo…'}
          </button>
          {kit.logo !== null && (
            <button type="button" onClick={() => { change({ logo: null }); }} className={`${SMALL} ui-btn--danger`}>Remove logo</button>
          )}
        </div>
        <p className="mt-1.5 text-[11px] text-ink-faint">A PNG with a transparent background works best.</p>
        {upload.error !== null && <p role="alert" className="mt-1 text-[11px] text-danger">{upload.error}</p>}
        <input
          ref={logoInput}
          type="file"
          accept={PHOTO_ACCEPT_ATTRIBUTE}
          hidden
          aria-label="Choose a logo"
          data-kit-logo-input
          onChange={(event) => {
            void addFiles([...(event.target.files ?? [])].slice(0, 1));
            event.target.value = '';
          }}
        />
      </div>

      <div>
        <h3 className="ui-overline mb-1.5">Colours <span className="ui-overline-note">up to {MAX_KIT_COLOURS}</span></h3>
        <ul className="flex flex-wrap gap-2" aria-label="Brand colours">
          {kit.colours.map((colour, index) => (
            <li key={`${index}-${colour}`} className="flex items-center gap-1 rounded-md border border-edge bg-panel py-1 pl-1 pr-0.5" data-kit-colour={index}>
              <input
                type="color"
                value={colour}
                aria-label={`Colour ${index + 1}`}
                onChange={(event) => { saveKit(recolour(latest(), index, event.target.value)); }}
                className="size-8 shrink-0 cursor-pointer rounded border border-edge-field bg-panel p-0.5 pointer-coarse:size-11"
              />
              <span className="tabular w-[4.5rem] text-[11px] uppercase text-ink-muted">{colour}</span>
              {kit.colours.length > 1 && (
                <button
                  type="button"
                  aria-label={`Remove colour ${index + 1}`}
                  onClick={() => { saveKit(removeColour(latest(), index)); }}
                  className="ui-iconbtn size-8 shrink-0 pointer-coarse:size-11"
                >
                  <Icon name="close" size={14} />
                </button>
              )}
            </li>
          ))}
          {kit.colours.length < MAX_KIT_COLOURS && (
            <li className="flex">
              <button
                type="button"
                data-add-colour
                onClick={() => {
                  const colours = latest().colours;
                  change({ colours: [...colours, SPARE_COLOURS.find((c) => !colours.includes(c)) ?? '#888888'] });
                }}
                className={`${SMALL} ui-btn--secondary self-center`}
              >
                + Add colour
              </button>
            </li>
          )}
        </ul>
      </div>

      <div>
        <h3 className="ui-overline mb-1.5">Where they go <span className="ui-overline-note">Auto picks a readable mix</span></h3>
        <div className="grid gap-2 sm:grid-cols-2">
          {PALETTE_ROLES.map((role) => (
            <RoleRow key={role} kit={kit} role={role} auto={derived[role]} value={palette[role]} onChange={(value) => {
              const current = latest();
              const others = Object.fromEntries(Object.entries(current.roles).filter(([key]) => key !== role));
              saveKit({ ...current, roles: value === '' ? others : { ...others, [role]: value } });
            }} />
          ))}
        </div>
        {!readable && (
          <p role="status" className="mt-2 text-[11px] text-danger" data-kit-contrast>
            Text on the background is hard to read ({contrast(palette.ink, palette.bg).toFixed(1)}:1). Choose Auto for Text, or a lighter or darker colour.
          </p>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        {([['fontHeadline', 'Headings', ids.headline], ['fontBody', 'Body text', ids.body]] as const).map(([field, label, id]) => (
          <div key={field}>
            <label htmlFor={id} className="ui-overline mb-1.5 block">{label}</label>
            <select id={id} value={kit[field]} onChange={(event) => { change({ [field]: event.target.value }); }} className={FIELD}>
              {KIT_FONTS.map((font) => <option key={font} value={font}>{fontLabel(font)}</option>)}
            </select>
            <p aria-hidden className="mt-1 truncate text-[18px] leading-tight" style={{ fontFamily: familyOf(kit[field]), fontWeight: field === 'fontHeadline' ? 800 : 500 }}>
              {field === 'fontHeadline' ? 'Big news today' : 'The quick brown fox'}
            </p>
          </div>
        ))}
      </div>

      <div>
        <label htmlFor={ids.handle} className="ui-overline mb-1.5 block">Handle or watermark</label>
        <input
          id={ids.handle}
          type="text"
          value={kit.handle}
          maxLength={MAX_KIT_HANDLE}
          placeholder="@yourbrand"
          aria-describedby={`${ids.handle}-note`}
          onChange={(event) => { change({ handle: event.target.value }); }}
          className={FIELD}
        />
        <p id={`${ids.handle}-note`} className="mt-1 text-[11px] text-ink-faint">Goes beside the logo on designs that place one. Optional.</p>
      </div>

      <Toggle label="Start new designs with this kit" checked={forNew} onChange={setStartWithKit} />

      <div className="flex flex-wrap items-center gap-2 border-t border-edge pt-3">
        {confirming ? (
          <span role="group" aria-label={`Confirm deleting ${kit.name}`} className="flex flex-wrap items-center gap-2">
            <span className="text-[12px] text-ink-muted">Delete “{kit.name}” from this device?</span>
            <button type="button" onClick={() => { deleteKit(kit.id); showToast(`Deleted “${kit.name}”.`); }} className={`${SMALL} ui-btn--danger`}>Delete</button>
            <button type="button" onClick={() => { setConfirming(false); }} className={`${SMALL} ui-btn--secondary`}>Keep</button>
          </span>
        ) : (
          <button type="button" onClick={() => { setConfirming(true); }} className={`${SMALL} ui-btn--danger`}>Delete kit</button>
        )}
      </div>
    </div>
  );
}

/** One role's colour: Auto, one of the brand's, or white or black. */
function RoleRow({ kit, role, auto, value, onChange }: {
  kit: BrandKit;
  role: PaletteRole;
  auto: string;
  value: string;
  onChange: (value: string) => void;
}): React.JSX.Element {
  const id = useId();
  const chosen = kit.roles[role] ?? '';
  const extra = ['#ffffff', '#141418'].filter((c) => !kit.colours.includes(c));
  // A colour taken from a design that is not one of the kit's own: still shown as what it is.
  const custom = chosen !== '' && !kit.colours.includes(chosen) && !extra.includes(chosen) ? chosen : null;
  return (
    <div className="flex items-center gap-2">
      <span aria-hidden className="size-6 shrink-0 rounded border border-edge" style={{ background: value }} />
      <label htmlFor={id} className="w-28 shrink-0 text-[12px] text-ink-muted">{ROLE_LABELS[role]}</label>
      <select id={id} value={chosen} data-kit-role={role} onChange={(event) => { onChange(event.target.value); }} className={`${FIELD} min-w-0 flex-1`}>
        <option value="">Auto ({auto})</option>
        {kit.colours.map((colour, index) => <option key={`${index}-${colour}`} value={colour}>Colour {index + 1} ({colour})</option>)}
        {custom !== null && <option value={custom}>From a design ({custom})</option>}
        {extra.map((colour) => <option key={colour} value={colour}>{colour === '#ffffff' ? 'White' : 'Near black'} ({colour})</option>)}
      </select>
    </div>
  );
}
