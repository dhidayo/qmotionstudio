import { useAccount } from '@/account/account';
import { InboxWindowHost } from '@/messages/InboxWindowHost';
import { useEditor } from '@/state/store';
import { saveAndLeave } from './reload';

/** The studio's host for the Inbox window (D-218): a link in it that leaves saves the open design first. */
export function StudioInboxWindow(): React.JSX.Element | null {
  const account = useAccount().account;
  if (account === null) return null;
  return <InboxWindowHost account={account} leave={(url) => { saveAndLeave(useEditor.getState().project, url); }} />;
}
