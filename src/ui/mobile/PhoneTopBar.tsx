import { useEditor } from '@/state/store';
import { useOverlays } from '@/ui/shell/overlays';
import { Icon } from './Icon';
import { AccountButton } from '@/ui/shell/AccountMenu';
import { CloudBadge } from '@/ui/cloud/CloudStatus';
import { CommentsButton } from '@/ui/comments/CommentsPanel';
import { ShareButton } from '@/ui/team/ShareButton';
import { homeLinkProps } from '@/ui/shell/goHome';
import { inertWhen, useViewOnly, VIEW_ONLY_DIM } from '@/ui/team/viewOnly';

/**
 * The phone's top bar (D-109): one row, nothing hidden off the edge.
 *
 * The desktop bar is twice a phone's width and scrolled sideways, which hid
 * the Export button — "who would know there are some hidden elements on the
 * top-right?" Here there are three things: the design (and its menu), the
 * frame shape, and Export. Everything else moved into the project menu.
 * And since D-175 the account's circle at the end, as on a computer.
 */
export function PhoneTopBar(): React.JSX.Element {
  const name = useEditor((s) => s.project.name);
  const aspect = useEditor((s) => s.project.aspect);
  const setExporting = useEditor((s) => s.setExporting);
  const open = useOverlays((o) => o.openPhonePanel);
  // The frame shape cannot be changed on a team design this person cannot change (D-203).
  const viewOnly = useViewOnly();

  return (
    <>
    <header
      // Frosted, like the computer's bar (D-174). Tighter under 440 pixels, and tighter again under 380, so the project's name keeps its room (D-193, D-228, D-231).
      className="glass-bar flex shrink-0 items-center gap-1.5 border-b max-[439px]:gap-1 max-[379px]:gap-px"
      /*
       * Safe areas (D-179): the 52px row sits below the notch, not inside a
       * 52px box the notch then took most of; held sideways, it clears the
       * rounded corners and the camera at either side.
       */
      style={{
        height: 'calc(52px + env(safe-area-inset-top, 0px))',
        paddingTop: 'env(safe-area-inset-top, 0px)',
        paddingLeft: 'max(6px, env(safe-area-inset-left, 0px))',
        paddingRight: 'max(6px, env(safe-area-inset-right, 0px))',
      }}
    >
      {/*
        * The menu is the three lines everyone knows as "menu" (D-113). The
        * logo alone was the way in, and "no one will know that the menu icon
        * is the menu".
        */}
      <button
        type="button"
        onClick={() => { open('project'); }}
        aria-label="Menu"
        data-phone-menu
        // Under 380 pixels the icon buttons are 36 wide (44 tall), so the name keeps several letters with the logo in the bar (D-232).
        className="ui-iconbtn size-11 shrink-0 text-ink max-[379px]:w-9"
      >
        <Icon name="menu" size={24} />
      </button>
      {/*
        * The logo is the way back to Home (D-213, D-215), saved first, on
        * every phone and every plan (D-231). It used to give way under 380
        * pixels, and under 440 on a team member's bar, where Share pushed it
        * out; now Share is in the menu below 440 pixels instead, beside the
        * Inbox, and the bar's gaps and pills are a little tighter there.
        */}
      <a
        {...homeLinkProps()}
        aria-label="Home"
        title="Home"
        data-studio-brand
        // Only as wide as the logo, so the name keeps the room it had (D-193); 44 pixels tall for a finger.
        className="flex h-11 w-[30px] shrink-0 items-center justify-center rounded-lg max-[379px]:w-7"
      >
        <img src="/brand-mark.png" alt="" aria-hidden width={26} height={26} className="size-[26px] rounded-md" />
      </a>
      <button
        type="button"
        onClick={() => { open('project'); }}
        // Named by its words, the account's state under the name among them (WCAG 2.5.3), with "Design:" and "Menu" said around them.
        data-phone-project
        className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg pr-1 text-left"
      >
        {/* The name ends in an ellipsis after several letters (D-193). */}
        <span className="sr-only">Design: </span>
        <span className="flex min-w-0 flex-col">
          <span className="min-w-0 truncate text-[14px] font-semibold" data-phone-title>{name}</span>
          {/* Cloud save's state under the name (D-195): only while signed in, so the bar is unchanged signed out. */}
          <CloudBadge phone />
        </span>
        <span className="sr-only">. Menu</span>
      </button>

      <button
        type="button"
        onClick={() => { open('aspect'); }}
        aria-label={`Frame shape ${aspect}. Change`}
        data-phone-aspect
        {...inertWhen(viewOnly)}
        // 44px to the finger, around a slimmer pill (D-169).
        className={`flex h-11 min-w-11 shrink-0 items-center justify-center max-[379px]:min-w-9 ${viewOnly ? VIEW_ONLY_DIM : ''}`}
      >
        {/* Under 380 pixels the pill alone says it can be pressed: its arrow's room goes to the name (D-228). */}
        <span className="ui-chip h-8 gap-1 px-3 text-[13px] font-medium tabular max-[439px]:gap-0.5 max-[439px]:px-2 max-[379px]:px-1.5">
          {aspect} <span aria-hidden className="text-ink-faint max-[379px]:hidden"><Icon name="down" size={14} /></span>
        </span>
      </button>

      {/* Share with the team (D-205), and Comments (D-202): private notes on a design not shared (D-210). */}
      {/* Share stays in the bar from 440 pixels up; below that it is in the menu, beside the Inbox (D-231). */}
      <span className="contents max-[439px]:hidden"><ShareButton phone /></span>
      <CommentsButton phone />
      <button
        type="button"
        onClick={() => { setExporting(true); }}
        data-tour="export"
        className="flex h-11 shrink-0 items-center"
      >
        {/* The one main action, in the accent (D-176). */}
        <span className="ui-btn ui-btn--cta min-h-8 px-4 text-[13px] max-[439px]:px-3 max-[379px]:px-2">Export</span>
      </button>
      {/* The account (D-175): the same window as the computer's, from the same corner. */}
      <AccountButton phone />
    </header>
    {/* Under the bar rather than in it (D-193): beside the name it took the name's last letters on a small phone. */}
    <SaveWarning />
    </>
  );
}

/**
 * Said when a save fails, and only then (D-111). The phone has no room for the
 * computer's "Saved" badge, but "your work is not being kept" is the one thing
 * nobody may be left to discover after a reload.
 */
function SaveWarning(): React.JSX.Element | null {
  const state = useEditor((s) => s.saveState);
  if (state !== 'failed') return null;
  return (
    <p
      role="alert"
      data-save-state="failed"
      className="shrink-0 px-3 py-1 text-center text-[12px] font-semibold"
      style={{ background: 'var(--c-pro-soft)', color: 'var(--c-danger)' }}
    >
      Not saved. Your latest changes are not being kept on this device.
    </p>
  );
}
