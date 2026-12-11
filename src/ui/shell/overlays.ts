import { create } from 'zustand';
import type { ElementTarget } from '@/document/actions';
import type { ElementCategory, FrameCategory } from '@/core/effects/types';

/**
 * The editor's floating surfaces: the right-click menu and the effect picker.
 *
 * Kept apart from the document store because they are pure presentation —
 * nothing here is saved, undone or exported — and because they can be opened
 * from anywhere (the timeline, the canvas, the inspector) while being drawn in
 * exactly one place, the shell.
 */

export type MenuItem =
  | {
      readonly kind?: 'item';
      readonly label: string;
      /** A short line under the label: what it does. */
      readonly hint?: string;
      /**
       * The key or gesture that does the same, device-neutral ("mod+D",
       * "Enter", "double-click"): shown as this device writes it, and not at
       * all on one with no keyboard (D-161). A `hint` wins over it.
       */
      readonly keys?: string;
      readonly danger?: boolean;
      readonly disabled?: boolean;
      readonly onSelect: () => void;
    }
  | { readonly kind: 'separator' };

export type ContextMenuState = {
  readonly x: number;
  readonly y: number;
  readonly title: string;
  readonly items: readonly MenuItem[];
};

/** Where a picked effect goes. */
export type PickerTarget =
  | { readonly kind: 'scene' }
  | { readonly kind: 'timeline' }
  | { readonly kind: 'element'; readonly target: ElementTarget; readonly label: string };

export type PickerState = {
  readonly target: PickerTarget;
  /** Opens on one category — "Entrance…" from a menu opens on entrances. */
  readonly category?: FrameCategory | ElementCategory;
};

/** What a "Replace…" is replacing. */
export type PhotoTarget =
  | { readonly kind: 'slot'; readonly index: number }
  | { readonly kind: 'overlay'; readonly id: string }
  | { readonly kind: 'logo' }
  /** The scene's background picture (D-120). */
  | { readonly kind: 'background' };

/**
 * The phone layout's panels (D-109) — one open at a time, each a bottom sheet.
 * `element` edits whatever is selected; `timeline` is Corporate Ads' full
 * timeline, folded away the rest of the time.
 */
export type PhonePanel =
  | 'designs' | 'photos' | 'text' | 'motion' | 'effects' | 'style' | 'add'
  | 'project' | 'aspect' | 'element' | 'timeline' | 'scene' | 'elements';

/**
 * The elements picker (D-158): shapes, stickers and numbers. Opens on a
 * category — the add bar's "+ Element" opens on all of them (D-163) — or, with `replace`,
 * swaps the content of an element already on the picture.
 */
export type ElementPickerCategory = 'Shapes' | 'Stickers' | 'Numbers';
export type ElementPickerState = {
  readonly category?: ElementPickerCategory;
  /** The overlay whose content a pick replaces (Change sticker…), instead of adding one. */
  readonly replace?: string;
};

/** Zoom and pan of the preview on a phone, from a pinch. 1 is fitted to the screen. */
export type ViewZoom = { readonly scale: number; readonly x: number; readonly y: number };

export const NO_ZOOM: ViewZoom = { scale: 1, x: 0, y: 0 };

type OverlayState = {
  phonePanel: PhonePanel | null;
  /** Which section the panel opens on, by the start of its title (D-114). */
  phoneSection: string | null;
  openPhonePanel: (panel: PhonePanel | null, section?: string) => void;
  viewZoom: ViewZoom;
  setViewZoom: (zoom: ViewZoom) => void;
  /** The canvas element whose text is being typed into, by its selection key (D-107). */
  textEdit: string | null;
  openTextEdit: (key: string | null) => void;
  /** The "Replace photo" chooser. */
  photoPicker: PhotoTarget | null;
  openPhotoPicker: (target: PhotoTarget | null) => void;
  /**
   * The inspector as a sheet, below desktop width, and the section to bring
   * into view in it (and beside the picture on a desktop) — "Background" from
   * the canvas menu (D-120), or an element's own section (D-158).
   */
  inspectorSheet: boolean;
  setInspectorSheet: (open: boolean) => void;
  inspectorSection: string | null;
  focusInspectorSection: (section: string | null) => void;
  /** Bumped by the menu's Rename, which the project title answers (D-141). */
  renameAsked: number;
  askRename: () => void;
  saveAsOpen: boolean;
  setSaveAsOpen: (open: boolean) => void;
  /** The brand kits window (D-196). */
  brandKitsOpen: boolean;
  setBrandKitsOpen: (open: boolean) => void;
  /** The list of keyboard shortcuts. */
  shortcutsOpen: boolean;
  setShortcutsOpen: (open: boolean) => void;
  menu: ContextMenuState | null;
  picker: PickerState | null;
  /** The scene-design picker (D-097): adding a scene, or changing one. */
  scenePicker: 'add' | 'replace' | null;
  openScenePicker: (mode: 'add' | 'replace' | null) => void;
  openMenu: (menu: ContextMenuState) => void;
  closeMenu: () => void;
  openPicker: (picker: PickerState) => void;
  closePicker: () => void;
  /** The sound library (D-156): background sounds and effects. */
  soundPicker: boolean;
  openSoundPicker: (open: boolean) => void;
  /** The elements picker (D-158). */
  elementPicker: ElementPickerState | null;
  openElementPicker: (state: ElementPickerState | null) => void;
};

export const useOverlays = create<OverlayState>((set) => ({
  menu: null,
  picker: null,
  phonePanel: null,
  phoneSection: null,
  openPhonePanel: (phonePanel, section) => { set({ phonePanel, phoneSection: section ?? null, menu: null }); },
  viewZoom: NO_ZOOM,
  setViewZoom: (viewZoom) => { set({ viewZoom }); },
  textEdit: null,
  openTextEdit: (textEdit) => { set({ textEdit, menu: null }); },
  photoPicker: null,
  openPhotoPicker: (photoPicker) => { set({ photoPicker, menu: null }); },
  inspectorSheet: false,
  setInspectorSheet: (inspectorSheet) => { set({ inspectorSheet, menu: null }); },
  inspectorSection: null,
  focusInspectorSection: (inspectorSection) => { set({ inspectorSection, menu: null }); },
  renameAsked: 0,
  askRename: () => { set((state) => ({ renameAsked: state.renameAsked + 1, menu: null })); },
  saveAsOpen: false,
  setSaveAsOpen: (saveAsOpen) => { set({ saveAsOpen, menu: null }); },
  brandKitsOpen: false,
  setBrandKitsOpen: (brandKitsOpen) => { set({ brandKitsOpen, menu: null }); },
  shortcutsOpen: false,
  setShortcutsOpen: (shortcutsOpen) => { set({ shortcutsOpen, menu: null }); },
  scenePicker: null,
  openScenePicker: (scenePicker) => { set({ scenePicker, menu: null }); },
  openMenu: (menu) => { set({ menu }); },
  closeMenu: () => { set({ menu: null }); },
  openPicker: (picker) => { set({ picker, menu: null }); },
  closePicker: () => { set({ picker: null }); },
  soundPicker: false,
  openSoundPicker: (soundPicker) => { set({ soundPicker, menu: null }); },
  elementPicker: null,
  openElementPicker: (elementPicker) => { set({ elementPicker, menu: null }); },
}));
