import { isDevAccount, useAccount } from '@/account/account';
import { openInbox } from '@/messages/inboxWindowState';
import { unreadWords } from '@/messages/rules';
import { useUnread } from '@/messages/unread';
import { useEditor } from '@/state/store';
import { saveAndLeave } from '@/ui/shell/reload';
import { ShareButton } from '@/ui/team/ShareButton';

/**
 * The team's rows in the phone's menu (D-231): the Inbox, with its unread
 * count, and Share where a narrow phone's bar has no room for it.
 *
 * A team member's phone bar held Share and Comments as well as Home, and
 * Home was pushed out; the Inbox had no button of its own at all, only a
 * figure on the avatar. Now Home stays in the bar on every plan, and these
 * are one press from Menu. The Inbox opens in its window over the studio
 * (D-218); without one, it is the page, the design saved first.
 */
export function PhoneTeamRows({ onClose }: { readonly onClose: () => void }): React.JSX.Element | null {
  const account = useAccount().account;
  const onTeam = account !== null && account.plan === 'team';
  const unread = useUnread(onTeam && !isDevAccount() ? account.id : null)?.total ?? 0;
  if (!onTeam) return null;
  return (
    <>
      <button
        type="button"
        data-phone-inbox
        onClick={() => {
          onClose();
          if (!openInbox()) saveAndLeave(useEditor.getState().project, '/inbox');
        }}
        className="ui-menu-item flex min-h-11 w-full items-center justify-between gap-3 px-2 py-2.5 text-left text-[15px] hover:bg-sunk active:bg-sunk"
      >
        <span>Inbox</span>
        <span className={`shrink-0 text-[13px] ${unread > 0 ? 'font-semibold text-ink' : 'text-ink-faint'}`} data-phone-inbox-unread={unread}>
          {unread > 0 ? unreadWords(unread) : 'None unread'}
        </span>
      </button>
      {/* In the bar from 440 pixels up; here below that, where the bar gives its room to Home and the name. */}
      <div className="min-[440px]:hidden">
        <ShareButton row />
      </div>
    </>
  );
}
