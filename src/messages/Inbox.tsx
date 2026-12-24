import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Avatar } from '@/account/Avatar';
import type { Account } from '@/account/account';
import { bodyParts, designLink, type TeamDesignSummary } from '@/cloud/teamDesigns';
import { teamApi } from '@/cloud/teamApi';
import '@/landing/landing.css';
import '@/landing/pricing/order.css';
import './inbox.css';
import { messagesApi } from './api';
import { Composer } from './Composer';
import { AttachmentList } from './Attachments';
import { GroupDialog, type GroupDialogMode } from './GroupDialog';
import { leftWords } from './groups';
import { LeaveGroup } from './LeaveGroup';
import { labelOf } from './mentionText';
import {
  MESSAGE_POLL_HIDDEN_MS, MESSAGE_POLL_MS, badgeFigure, canManageGroups, eventWords, unreadWords,
  type ConversationSummary, type ConversationsAnswer, type InboxAnswer, type InboxItem, type MessagePerson, type TeamMessage,
} from './rules';
import type { TeamRole } from '@/orders/teamRoles';
import { refreshUnread } from './unread';
import { sharedDesignWords, splitSharedDesigns, type SharedDesignRef } from './sharedDesign';

/**
 * The Inbox (D-206): the team chat, direct conversations and "Mentions and
 * comments", in one place, on its own page at `/inbox` (InboxPage.tsx) or in
 * a window over the studio and Home (InboxPanel.tsx, D-218); it takes over the account menu's Mentions
 * (D-202), and `/mentions` comes here.
 *
 * On a computer the conversations are on the left (Team chat first, then
 * the caller's groups (D-211), then direct ones, each with its picture and
 * unread count) and the chosen one on
 * the right. On a phone the list fills the screen, and a conversation opens
 * over it with a Back button. The chosen conversation is in the address
 * (`?c=`; `?view=mentions` for mentions), so a link from an email opens it.
 * In the window the address stays the page's own: the place is kept inside.
 *
 * No sockets: while the page is open it asks for news every twelve seconds
 * with the tab in view, at once when the tab comes back, and only every two
 * minutes while it is hidden.
 */
/* ── Where we are: the address ──────────────────────────────────────────── */

export type Place = { readonly kind: 'list' } | { readonly kind: 'conversation'; readonly id: string } | { readonly kind: 'mentions' };

function readPlace(): Place {
  const query = new URLSearchParams(location.search);
  const id = query.get('c');
  if (id !== null && /^[A-Za-z0-9-]{1,64}$/.test(id)) return { kind: 'conversation', id };
  if (query.get('view') === 'mentions') return { kind: 'mentions' };
  return { kind: 'list' };
}

const placeUrl = (place: Place): string =>
  place.kind === 'conversation' ? `/inbox?c=${encodeURIComponent(place.id)}` : place.kind === 'mentions' ? '/inbox?view=mentions' : '/inbox';

function useNarrow(): boolean {
  const query = '(max-width: 760px)';
  const [narrow, setNarrow] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const list = window.matchMedia(query);
    const change = (): void => { setNarrow(list.matches); };
    list.addEventListener('change', change);
    return () => { list.removeEventListener('change', change); };
  }, []);
  return narrow;
}

/**
 * Runs `ask` now, then every `MESSAGE_POLL_MS` while the tab is visible, at
 * once when it becomes visible again, and every `MESSAGE_POLL_HIDDEN_MS`
 * while it is hidden.
 */
function usePoll(ask: () => Promise<void>, on: boolean): void {
  const latest = useRef(ask);
  latest.current = ask;
  useEffect(() => {
    if (!on) return undefined;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const life = { alive: true };
    // Asked as a function: the page may have closed while `ask` was waiting.
    const gone = (): boolean => !life.alive;
    const next = (): void => {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => { void run(); }, document.visibilityState === 'visible' ? MESSAGE_POLL_MS : MESSAGE_POLL_HIDDEN_MS);
    };
    const run = async (): Promise<void> => {
      if (gone()) return;
      await latest.current();
      if (!gone()) next();
    };
    const shown = (): void => { if (document.visibilityState === 'visible') void run(); else next(); };
    void run();
    document.addEventListener('visibilitychange', shown);
    return () => {
      life.alive = false;
      if (timer !== null) clearTimeout(timer);
      document.removeEventListener('visibilitychange', shown);
    };
  }, [on]);
}

/* ── The Inbox ──────────────────────────────────────────────────────────── */

export function Inbox({ account, inWindow }: {
  readonly account: Account;
  /** Drawn in a window over another page (D-218): where it starts, and the address is never changed. */
  readonly inWindow?: { readonly start: Place };
}): React.JSX.Element {
  const [answer, setAnswer] = useState<ConversationsAnswer | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [feedUnread, setFeedUnread] = useState(0);
  const [place, setPlace] = useState<Place>(() => inWindow?.start ?? readPlace());
  const windowed = inWindow !== undefined;
  const narrow = useNarrow();
  const listRef = useRef<HTMLDivElement>(null);
  const [groupDialog, setGroupDialog] = useState<GroupDialogMode | null>(null);
  const [left, setLeft] = useState<{ readonly words: string } | null>(null);
  const leftNote = useRef<HTMLParagraphElement>(null);
  // After the conversation that opens next has taken focus for its heading: the line saying the group was left takes it.
  useEffect(() => { if (left !== null) leftNote.current?.focus(); }, [left]);

  const load = useCallback(async () => {
    const [result, feed] = await Promise.all([messagesApi.conversations(), messagesApi.unread()]);
    if (result.ok) { setAnswer(result.data); setProblem(null); } else if (answer === null) setProblem(result.message);
    if (feed.ok) setFeedUnread(feed.data.mentions);
  }, [answer]);
  usePoll(load, true);

  // The team's shared designs, once, to name the designs shared in messages (D-208).
  const [designs, setDesigns] = useState<ReadonlyMap<string, TeamDesignSummary>>(NO_DESIGNS);
  const onActiveTeam = answer?.team?.active === true;
  useEffect(() => {
    if (!onActiveTeam) return undefined;
    let alive = true;
    void teamApi.designs().then((result) => {
      if (alive && result.ok) setDesigns(new Map(result.data.designs.map((d) => [`${d.ownerId}.${d.projectId}`, d])));
    });
    return () => { alive = false; };
  }, [onActiveTeam]);

  useEffect(() => {
    if (windowed) return undefined;
    const back = (): void => { setPlace(readPlace()); };
    window.addEventListener('popstate', back);
    return () => { window.removeEventListener('popstate', back); };
  }, [windowed]);

  const go = useCallback((next: Place) => {
    if (next.kind !== 'list') setLeft(null);
    if (!windowed && placeUrl(next) !== `${location.pathname}${location.search}`) history.pushState(history.state, '', placeUrl(next));
    setPlace(next);
  }, [windowed]);

  if (problem !== null && answer === null) return <p className="of-note" role="alert" data-inbox-problem>{problem}</p>;
  if (answer === null) return <p className="of-note" role="status">Loading your messages…</p>;
  if (answer.team === null) return <NotOnTeam />;
  if (!answer.team.active) return <TeamEnded owner={answer.team.role === 'owner'} />;

  const conversations = answer.conversations;
  // On a computer something is always open: the team chat to begin with.
  const shown: Place = place.kind === 'list' && !narrow && conversations[0] !== undefined ? { kind: 'conversation', id: conversations[0].id } : place;
  const open = shown.kind === 'conversation' ? conversations.find((c) => c.id === shown.id) ?? null : null;
  /**
   * The caller left a group (D-227): it goes from the list at once, the badge
   * and the list are asked afresh, and a line says so where focus lands.
   */
  const afterLeaving = (id: string, title: string): void => {
    setAnswer({ ...answer, conversations: answer.conversations.filter((c) => c.id !== id) });
    setLeft({ words: leftWords(title) });
    go({ kind: 'list' });
    void load();
    void refreshUnread();
  };

  const backToList = (): void => {
    go({ kind: 'list' });
    requestAnimationFrame(() => {
      const target = shown.kind === 'mentions' ? '[data-inbox-mentions-link]' : `[data-conversation-link="${shown.kind === 'conversation' ? shown.id : ''}"]`;
      listRef.current?.querySelector<HTMLElement>(target)?.focus();
    });
  };

  return (
    <DesignNames.Provider value={designs}>
    <div className="ib" data-inbox data-inbox-showing={shown.kind}>
      <p className="sr-only ib-lede">Your team’s chat, your groups, your direct messages, and where people mentioned you or commented on your designs.</p>
      <div className="ib-body">
        <div className="ib-side" ref={listRef} hidden={narrow && shown.kind !== 'list'}>
          <p className="ib-left-note" role="status" ref={leftNote} tabIndex={-1} hidden={left === null} data-left-group-note>{left?.words}</p>
          <ConversationList
            account={account}
            answer={answer}
            current={shown}
            feedUnread={feedUnread}
            onOpen={go}
            onStarted={async (id) => { await load(); go({ kind: 'conversation', id }); }}
            onGroups={setGroupDialog}
          />
          <EmailSetting emails={answer.emails} onChange={(emails) => { setAnswer({ ...answer, emails }); }} />
        </div>
        <div className="ib-main" hidden={narrow && shown.kind === 'list'}>
          {shown.kind === 'mentions' && (
            <MentionsView narrow={narrow} onBack={backToList} onRead={() => { setFeedUnread(0); void refreshUnread(); }} onOpen={go} />
          )}
          {shown.kind === 'conversation' && open !== null && (
            <ConversationView
              key={open.id}
              summary={open}
              people={answer.people}
              meId={account.id}
              narrow={narrow}
              role={answer.team.role}
              onBack={backToList}
              onRead={() => { void load(); void refreshUnread(); }}
              onManage={() => {
                setGroupDialog({ kind: 'edit', group: { id: open.id, title: open.title, memberIds: open.members ?? [], member: true, createdAt: 0 } });
              }}
              onLeft={() => { afterLeaving(open.id, open.title); }}
            />
          )}
          {shown.kind === 'conversation' && open === null && (
            <div className="ib-pane ib-empty-pane" data-conversation-missing>
              <h2 className="ib-h2" tabIndex={-1}>Not found</h2>
              <p className="of-note">That conversation is not one of yours, the person is no longer on your team, or the group was deleted.</p>
              {narrow && <button type="button" className="ui-btn ui-btn--secondary ib-btn" onClick={backToList}>Back to the list</button>}
            </div>
          )}
        </div>
      </div>
      {groupDialog !== null && (
        <GroupDialog
          mode={groupDialog}
          people={answer.people}
          meId={account.id}
          onClose={() => { setGroupDialog(null); }}
          onLeft={(id, title) => { setGroupDialog(null); afterLeaving(id, title); }}
          onChanged={(next) => {
            void load().then(() => {
              if (next !== null) go({ kind: 'conversation', id: next });
              else if (groupDialog.kind === 'edit' && shown.kind === 'conversation' && shown.id === groupDialog.group.id) go({ kind: 'list' });
            });
          }}
        />
      )}
    </div>
    </DesignNames.Provider>
  );
}

function NotOnTeam(): React.JSX.Element {
  return (
    <div className="of-card ib-empty" data-inbox-no-team>
      <h2 className="ib-h2">Messages are for teams</h2>
      <p>
        You are not on a team, so there are no messages here yet. With the Team plan, everyone on your team shares a chat, can write to
        each other directly, and is told here when someone mentions them or comments on a design they shared.
      </p>
      <p>If someone has invited you to their team, open the link in their email to join it.</p>
      <p><a className="ui-btn ui-btn--primary ib-btn" href="/pricing#team" data-inbox-team-plan>See the Team plan</a></p>
    </div>
  );
}

function TeamEnded({ owner }: { readonly owner: boolean }): React.JSX.Element {
  return (
    <div className="of-card ib-empty" data-inbox-team-ended>
      <h2 className="ib-h2">Your team’s messages are closed</h2>
      <p>{owner ? 'Your team plan has ended. Renew it to open your team’s messages again.' : 'Your team’s plan has ended. Ask your team owner to renew it.'}</p>
      {owner && <p><a className="ui-btn ui-btn--primary ib-btn" href="/team/plan">Renew the plan</a></p>}
    </div>
  );
}

/* ── The list ───────────────────────────────────────────────────────────── */

function Count({ n }: { readonly n: number }): React.JSX.Element | null {
  if (n === 0) return null;
  return (
    <>
      <span className="ib-count tabular" aria-hidden data-unread-count={n}>{badgeFigure(n)}</span>
      <span className="sr-only">, {unreadWords(n)}</span>
    </>
  );
}

const TEAM_PERSON = { id: 'team-chat', name: 'Team chat', email: '', image: null };

/** A group's mark in the list and its heading: two people. */
function GroupMark(): React.JSX.Element {
  return (
    <span className="ib-team-mark ib-group-mark" aria-hidden>
      <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
        <circle cx="9" cy="8.5" r="3.2" />
        <path d="M3.5 19c.6-3 2.8-4.8 5.5-4.8s4.9 1.8 5.5 4.8" />
        <circle cx="16.5" cy="9.5" r="2.6" />
        <path d="M15.8 14.3c2.3.1 4.1 1.7 4.7 4.2" />
      </svg>
    </span>
  );
}

function ConversationList({ account, answer, current, feedUnread, onOpen, onStarted, onGroups }: {
  readonly account: Account;
  readonly answer: ConversationsAnswer;
  readonly current: Place;
  readonly feedUnread: number;
  readonly onOpen: (place: Place) => void;
  readonly onStarted: (id: string) => Promise<void>;
  readonly onGroups: (mode: GroupDialogMode) => void;
}): React.JSX.Element {
  const manages = answer.team !== null && canManageGroups(answer.team.role);
  const link = (place: Place) => (event: React.MouseEvent<HTMLAnchorElement>): void => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    onOpen(place);
  };
  const team = answer.conversations.filter((c) => c.kind === 'team');
  const groups = answer.conversations.filter((c) => c.kind === 'group');
  const direct = answer.conversations.filter((c) => c.kind === 'direct');
  const row = (c: ConversationSummary): React.JSX.Element => {
    const here = current.kind === 'conversation' && current.id === c.id;
    return (
      <li key={c.id}>
        <a
          href={placeUrl({ kind: 'conversation', id: c.id })}
          aria-current={here ? 'page' : undefined}
          data-conversation-link={c.id}
          data-conversation-kind={c.kind}
          onClick={link({ kind: 'conversation', id: c.id })}
          className={`ib-row ${c.unread > 0 ? 'is-unread' : ''}`}
        >
          {c.kind === 'team'
            ? <span className="ib-team-mark" aria-hidden>#</span>
            : c.kind === 'group' ? <GroupMark /> : <Avatar person={c.with ?? TEAM_PERSON} size={40} />}
          <span className="ib-row-words">
            <span className="ib-row-title">{c.title}</span>
            <span className="ib-row-preview">{c.preview === '' ? (c.kind === 'team' ? 'Everyone on your team' : 'No messages yet') : c.preview}</span>
          </span>
          <Count n={c.unread} />
        </a>
      </li>
    );
  };
  const mentionsHere = current.kind === 'mentions';
  return (
    <nav className="ib-list" aria-label="Conversations" data-conversation-list>
      <ul>
        {team.map(row)}
        <li>
          <a
            href={placeUrl({ kind: 'mentions' })}
            aria-current={mentionsHere ? 'page' : undefined}
            data-inbox-mentions-link
            onClick={link({ kind: 'mentions' })}
            className={`ib-row ${feedUnread > 0 ? 'is-unread' : ''}`}
          >
            <span className="ib-team-mark" aria-hidden>@</span>
            <span className="ib-row-words">
              <span className="ib-row-title">Mentions and comments</span>
              <span className="ib-row-preview">Mentions of you, and comments on designs you shared</span>
            </span>
            <Count n={feedUnread} />
          </a>
        </li>
      </ul>
      <div className="ib-list-head">
        <h2 className="ib-h3" id="ib-groups">Groups</h2>
        {manages && (
          <span className="ib-list-actions">
            <button type="button" className="ui-btn ui-btn--quiet ui-btn--sm ib-btn" onClick={() => { onGroups({ kind: 'manage' }); }} data-manage-groups>
              Manage
            </button>
            <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm ib-btn" onClick={() => { onGroups({ kind: 'new' }); }} data-new-group>
              New group
            </button>
          </span>
        )}
      </div>
      {groups.length === 0
        ? <p className="ib-quiet" data-no-groups>{manages ? 'No groups yet. Choose New group to make one for some of your team.' : 'You are not in any groups yet. Your team owner or an admin can add you to one.'}</p>
        : <ul aria-labelledby="ib-groups" data-group-list>{groups.map(row)}</ul>}
      <div className="ib-list-head">
        <h2 className="ib-h3" id="ib-direct">Direct messages</h2>
        <NewMessage account={account} people={answer.people} onStarted={onStarted} />
      </div>
      {direct.length === 0
        ? <p className="ib-quiet" data-no-direct>No direct messages yet. Choose New message to write to someone on your team.</p>
        : <ul aria-labelledby="ib-direct">{direct.map(row)}</ul>}
    </nav>
  );
}

/** New message: choose someone on the team, and their conversation opens. */
function NewMessage({ account, people, onStarted }: {
  readonly account: Account;
  readonly people: readonly MessagePerson[];
  readonly onStarted: (id: string) => Promise<void>;
}): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const others = people.filter((p) => p.id !== account.id);
  const close = (): void => { setOpen(false); button.current?.focus(); };
  return (
    <div className="ib-new" onKeyDown={(event) => { if (event.key === 'Escape' && open) { event.stopPropagation(); close(); } }}>
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={`${id}-people`}
        onClick={() => { setOpen(!open); setProblem(null); }}
        className="ui-btn ui-btn--secondary ui-btn--sm ib-btn"
        data-new-message
      >
        New message
      </button>
      {open && (
        <div id={`${id}-people`} className="ib-new-panel" data-new-message-panel>
          {others.length === 0
            ? <p className="ib-quiet">Nobody else is on your team yet. Invite people from your team page.</p>
            : (
              <ul aria-label="Write to">
                {others.map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      disabled={busy}
                      data-new-message-to={p.email}
                      className="ib-person"
                      onClick={() => {
                        setBusy(true);
                        void messagesApi.startDirect(p.id).then(async (result) => {
                          setBusy(false);
                          if (!result.ok) { setProblem(result.message); return; }
                          setOpen(false);
                          await onStarted(result.data.id);
                        });
                      }}
                    >
                      <Avatar person={p} size={28} />
                      <span className="ib-row-words">
                        <span className="ib-row-title">{labelOf(p)}</span>
                        {p.name !== '' && <span className="ib-row-preview">{p.email}</span>}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          {problem !== null && <p role="alert" className="ib-problem">{problem}</p>}
        </div>
      )}
    </div>
  );
}

function EmailSetting({ emails, onChange }: { readonly emails: boolean; readonly onChange: (emails: boolean) => void }): React.JSX.Element {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const id = useId();
  return (
    <div className="ib-setting">
      <label className="ib-check" htmlFor={id}>
        <input
          id={id}
          type="checkbox"
          checked={emails}
          disabled={busy}
          data-message-emails
          onChange={(event) => {
            // Switched at once; refused, it switches back with the reason.
            const next = event.target.checked;
            setBusy(true);
            setProblem(null);
            onChange(next);
            void messagesApi.setEmails(next).then((result) => {
              setBusy(false);
              if (result.ok) { onChange(result.data.emails); return; }
              onChange(!next);
              setProblem(result.message);
            });
          }}
        />
        <span>Email me about messages I have not read</span>
      </label>
      <p className="ib-quiet">At most one email a conversation every ten minutes, for direct messages and mentions.</p>
      {problem !== null && <p role="alert" className="ib-problem">{problem}</p>}
    </div>
  );
}

/* ── A conversation ─────────────────────────────────────────────────────── */

const timeOnly = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });
const dayAndTime = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const fullTime = new Intl.DateTimeFormat('en-GB', { dateStyle: 'full', timeStyle: 'short' });

function when(ms: number): string {
  const today = new Date().toDateString() === new Date(ms).toDateString();
  return today ? timeOnly.format(ms) : dayAndTime.format(ms);
}

/** Newest first, no repeats; what came back replaces what was there. */
/** A message shown before the server has it (performance pass, 24 December 2026). */
const LOCAL_PREFIX = 'local-';
const isLocal = (m: TeamMessage): boolean => m.id.startsWith(LOCAL_PREFIX);

function merge(known: readonly TeamMessage[], fresh: readonly TeamMessage[]): TeamMessage[] {
  const byId = new Map(known.map((m) => [m.id, m]));
  for (const m of fresh) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => b.createdAt - a.createdAt || (b.id < a.id ? -1 : 1));
}

function ConversationView({ summary, people, meId, narrow, role, onBack, onRead, onManage, onLeft }: {
  readonly summary: ConversationSummary;
  readonly people: readonly MessagePerson[];
  readonly meId: string;
  readonly narrow: boolean;
  readonly role: TeamRole;
  readonly onBack: () => void;
  readonly onRead: () => void;
  readonly onManage: () => void;
  /** The caller left this group (D-227). */
  readonly onLeft: () => void;
}): React.JSX.Element {
  const [messages, setMessages] = useState<TeamMessage[] | null>(null);
  const [more, setMore] = useState(false);
  const [canSend, setCanSend] = useState(summary.canSend);
  const [problem, setProblem] = useState<string | null>(null);
  const [said, setSaid] = useState('');
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const seen = useRef<Set<string> | null>(null);
  const readUpTo = useRef(0);

  // A new conversation: focus goes to its heading.
  useEffect(() => { heading.current?.focus(); }, [summary.id]);

  const markRead = useCallback((list: readonly TeamMessage[]) => {
    // By the server's clock only: a message still sending has this device's time.
    const newest = list.find((m) => !isLocal(m));
    if (newest === undefined || newest.createdAt <= readUpTo.current || document.visibilityState !== 'visible') return;
    readUpTo.current = newest.createdAt;
    void messagesApi.read(summary.id, newest.createdAt).then(() => { onRead(); });
  }, [summary.id, onRead]);

  const ask = useCallback(async () => {
    const result = await messagesApi.messages(summary.id);
    if (!result.ok) { if (messages === null) setProblem(result.message); return; }
    setProblem(null);
    setCanSend(result.data.conversation.canSend);
    const fresh = result.data.messages;
    // New messages from others since the last look are announced once, politely, as one sentence.
    if (seen.current !== null) {
      const arrived = fresh.filter((m) => !seen.current?.has(m.id) && !m.mine && !m.deleted);
      if (arrived.length === 1) setSaid(`New message from ${arrived[0]?.authorName ?? 'someone'}.`);
      else if (arrived.length > 1) setSaid(`${String(arrived.length)} new messages.`);
    } else {
      setMore(result.data.more);
    }
    seen.current = new Set([...(seen.current ?? []), ...fresh.map((m) => m.id)]);
    setMessages((known) => {
      const merged = known === null ? [...fresh] : merge(known, fresh);
      markRead(merged);
      return merged;
    });
  }, [summary.id, messages, markRead]);
  usePoll(ask, true);

  // The newest is at the bottom: keep it in view as messages arrive, unless the person scrolled up to read.
  const newestId = messages?.[0]?.id;
  const atBottom = useRef(true);
  useEffect(() => {
    const el = scroller.current;
    if (el !== null && atBottom.current) el.scrollTop = el.scrollHeight;
  }, [newestId]);
  // A picture or clip (D-234) takes its height only once it loads: stay with the newest as it does.
  useEffect(() => {
    const el = scroller.current;
    if (el === null) return undefined;
    const grown = (): void => { if (atBottom.current) el.scrollTop = el.scrollHeight; };
    el.addEventListener('load', grown, true);
    el.addEventListener('loadedmetadata', grown, true);
    return () => {
      el.removeEventListener('load', grown, true);
      el.removeEventListener('loadedmetadata', grown, true);
    };
  }, []);

  const earlier = async (): Promise<void> => {
    const oldest = messages?.[messages.length - 1];
    if (oldest === undefined) return;
    setLoadingEarlier(true);
    const el = scroller.current;
    const from = el === null ? 0 : el.scrollHeight - el.scrollTop;
    const result = await messagesApi.messages(summary.id, { at: oldest.createdAt, id: oldest.id });
    if (!result.ok) { setProblem(result.message); setLoadingEarlier(false); return; }
    for (const m of result.data.messages) seen.current?.add(m.id);
    setMore(result.data.more);
    setMessages((known) => merge(known ?? [], result.data.messages));
    requestAnimationFrame(() => {
      if (el !== null) el.scrollTop = el.scrollHeight - from;
      setLoadingEarlier(false);
    });
  };

  const byId = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const readers = summary.kind === 'team' ? people
    : summary.kind === 'group' ? people.filter((p) => summary.members?.includes(p.id) === true)
      : people.filter((p) => p.id === meId || p.id === summary.with?.id);
  const who = summary.kind === 'team' ? 'Everyone on your team can read this.'
    : summary.kind === 'group' ? groupReaders(readers, meId)
      : 'Only the two of you can read this.';
  const ordered = messages === null ? [] : [...messages].reverse();

  return (
    <section className="ib-pane" aria-labelledby={`ib-title-${summary.id}`} data-conversation={summary.id} data-conversation-open-kind={summary.kind}>
      <header className="ib-pane-head">
        {narrow && (
          <button type="button" onClick={onBack} className="ui-btn ui-btn--quiet ib-btn ib-back" data-inbox-back aria-label="Back to conversations">
            <span aria-hidden>‹</span> Back
          </button>
        )}
        {summary.kind === 'team' ? <span className="ib-team-mark" aria-hidden>#</span>
          : summary.kind === 'group' ? <GroupMark /> : <Avatar person={summary.with ?? TEAM_PERSON} size={32} />}
        <div className="ib-pane-words">
          <h2 id={`ib-title-${summary.id}`} className="ib-h2" tabIndex={-1} ref={heading} data-conversation-title>{summary.title}</h2>
          <p className="ib-quiet" data-conversation-readers>{who}</p>
        </div>
        {summary.kind === 'group' && (
          <div className="ib-pane-actions">
            {canManageGroups(role) && (
              <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm ib-btn" onClick={onManage} data-manage-group aria-label={`Edit group ${summary.title}`}>
                Edit group
              </button>
            )}
            <LeaveGroup groupId={summary.id} title={summary.title} others={(summary.members ?? []).filter((id) => id !== meId).length} onLeft={onLeft} />
          </div>
        )}
      </header>
      <p className="sr-only" role="status" aria-live="polite" data-message-announce>{said}</p>
      <div
        className="ib-scroll"
        ref={scroller}
        data-message-scroll
        tabIndex={0}
        aria-label={`Messages in ${summary.title}`}
        onScroll={(event) => { const el = event.currentTarget; atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }}
      >
        {more && (
          <div className="ib-earlier">
            <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm ib-btn" disabled={loadingEarlier} onClick={() => { void earlier(); }} data-load-earlier>
              {loadingEarlier ? 'Loading…' : 'Load earlier messages'}
            </button>
          </div>
        )}
        {messages === null && problem === null && <p className="ib-quiet" role="status">Loading messages…</p>}
        {problem !== null && <p role="alert" className="ib-problem">{problem}</p>}
        {messages !== null && messages.length === 0 && (
          <p className="ib-quiet ib-first" data-no-messages>{summary.kind === 'team' ? 'No messages yet. Say hello to your team.' : `No messages yet. Write the first to ${summary.title}.`}</p>
        )}
        <ol className="ib-messages" data-messages>
          {ordered.map((m, i) => m.event !== null ? (
            <li key={m.id} className="ib-event" data-message-id={m.id} data-message-event={m.event}>
              <span>{eventWords(m.event, m.authorName, m.body, (id) => { const p = byId.get(id); return p === undefined ? 'someone who left the team' : labelOf(p); })}</span>
              {' '}
              <time dateTime={new Date(m.createdAt).toISOString()} title={fullTime.format(m.createdAt)} className="ib-time">{when(m.createdAt)}</time>
            </li>
          ) : (
            <MessageItem
              key={m.id}
              message={m}
              continued={continues(ordered[i - 1], m)}
              people={byId}
              readers={readers}
              meId={meId}
              conversationId={summary.id}
              onChanged={(changed) => { setMessages((known) => merge(known ?? [], [changed])); }}
            />
          ))}
        </ol>
      </div>
      <div className="ib-pane-foot">
        <Composer
          people={readers}
          meId={meId}
          label={`Message ${summary.title}`}
          placeholder={summary.kind === 'team' ? 'Write to your team' : `Write to ${summary.title}`}
          disabledReason={canSend ? null : `${summary.title} is no longer on your team, so you cannot write to them here. Your messages stay.`}
          attach
          onSubmit={async (body, attachmentIds, shown) => {
            // Shown at once, marked as sending; replaced by the server's copy, or taken back with the reason.
            const me = byId.get(meId);
            const local: TeamMessage = {
              id: `${LOCAL_PREFIX}${crypto.randomUUID()}`,
              authorId: meId,
              authorName: me === undefined ? 'You' : labelOf(me),
              authorImage: me?.image ?? null,
              body,
              createdAt: Date.now(),
              editedAt: null,
              deleted: false,
              moderated: false,
              authorGone: false,
              mine: true,
              canDelete: false,
              event: null,
              attachments: shown,
            };
            setMessages((known) => merge(known ?? [], [local]));
            if (scroller.current !== null) requestAnimationFrame(() => { if (scroller.current !== null) scroller.current.scrollTop = scroller.current.scrollHeight; });
            const result = await messagesApi.send(summary.id, body, attachmentIds);
            setMessages((known) => {
              const without = (known ?? []).filter((m) => m.id !== local.id);
              return result.ok ? merge(without, [result.data.message]) : without;
            });
            if (!result.ok) return result.message;
            seen.current?.add(result.data.message.id);
            onRead();
            return null;
          }}
        />
      </div>
    </section>
  );
}

/** "Only Ada, Alan and you can read this." for a group's heading. */
function groupReaders(readers: readonly MessagePerson[], meId: string): string {
  const others = readers.filter((p) => p.id !== meId).map(labelOf);
  if (others.length === 0) return 'Only you are in this group.';
  if (others.length > 4) return `Only the ${String(others.length + 1)} people in this group can read this.`;
  return `Only ${[...others, 'you'].slice(0, -1).join(', ')} and you can read this.`;
}

/** The team's shared designs by `<owner>.<project>`, to name a design shared in a message (D-208). */
const NO_DESIGNS: ReadonlyMap<string, TeamDesignSummary> = new Map();
const DesignNames = createContext<ReadonlyMap<string, TeamDesignSummary>>(NO_DESIGNS);

/**
 * A message's words: mentions marked, web addresses as plain links (never fetched or previewed), never HTML.
 * A link to one of the team's designs is a card under the words instead (D-208), outlined in the accent so it stands out.
 */
function Body({ body, people }: { readonly body: string; readonly people: ReadonlyMap<string, MessagePerson> }): React.JSX.Element {
  const designs: SharedDesignRef[] = [];
  const words: React.ReactNode[] = [];
  bodyParts(body).forEach((part, i) => {
    if (part.kind === 'mention') {
      const p = people.get(part.id);
      words.push(<span key={i} className="ib-mention" data-mention>@{p === undefined ? 'someone' : labelOf(p)}</span>);
      return;
    }
    const split = splitSharedDesigns(part.text, location.origin);
    for (const d of split.designs) if (!designs.some((e) => e.ownerId === d.ownerId && e.projectId === d.projectId)) designs.push(d);
    split.pieces.forEach((piece, j) => {
      if (piece.text.trim() === '' && split.designs.length > 0) return;
      words.push(piece.kind === 'link'
        ? <a key={`${String(i)}-${String(j)}`} href={piece.href} target="_blank" rel="noopener noreferrer nofollow" className="ib-link">{piece.text}</a>
        : <span key={`${String(i)}-${String(j)}`}>{piece.text}</span>);
    });
  });
  const wordy = words.length > 0;
  return (
    <>
      {(wordy || designs.length === 0) && <p className="ib-text" data-message-body>{words}</p>}
      {designs.length > 0 && (
        <ul className="ib-designs" data-shared-designs>
          {designs.map((d) => <li key={`${d.ownerId}.${d.projectId}`}><SharedDesignCard design={d} /></li>)}
        </ul>
      )}
    </>
  );
}

/** A design shared in a message (D-208): its name and who shared it, and a link to open it in the studio. */
function SharedDesignCard({ design }: { readonly design: SharedDesignRef }): React.JSX.Element {
  const known = useContext(DesignNames).get(`${design.ownerId}.${design.projectId}`);
  const { title, detail } = sharedDesignWords(known?.name ?? null, known?.ownerName ?? null);
  return (
    <a href={design.href} className="ib-design" data-shared-design={`${design.ownerId}.${design.projectId}`}>
      <span className="ib-design-mark" aria-hidden>
        <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">
          <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
          <path d="m3.5 16 4.6-4.6a1.6 1.6 0 0 1 2.3 0L15 16m-1.5-1.5 1.6-1.6a1.6 1.6 0 0 1 2.3 0l3.1 3.1" />
          <circle cx="15.5" cy="9" r="1.5" />
        </svg>
      </span>
      <span className="ib-design-words">
        <span className="ib-design-kind">Shared design</span>
        <span className="ib-design-name">{title}</span>
        <span className="ib-design-detail">{detail}</span>
      </span>
      <span className="ib-design-open" aria-hidden>Open</span>
    </a>
  );
}

/** The same person again within five minutes (D-234): drawn as one run of bubbles, their name and picture once. */
function continues(before: TeamMessage | undefined, m: TeamMessage): boolean {
  return before !== undefined && before.event === null && before.authorId === m.authorId && m.createdAt - before.createdAt < 5 * 60_000;
}

function MessageItem({ message: m, continued, people, readers, meId, conversationId, onChanged }: {
  readonly message: TeamMessage;
  readonly continued: boolean;
  readonly people: ReadonlyMap<string, MessagePerson>;
  readonly readers: readonly MessagePerson[];
  readonly meId: string;
  readonly conversationId: string;
  readonly onChanged: (message: TeamMessage) => void;
}): React.JSX.Element {
  const [editing, setEditing] = useState(false);
  // Words of an edit the server did not take, to try again with.
  const [retry, setRetry] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const pending = isLocal(m);
  // On a touch screen, Edit and Delete show once the message is tapped (D-234), as in a phone's messages.
  const [picked, setPicked] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const author = { id: m.authorId, name: m.authorGone ? '' : m.authorName, email: m.authorName, image: m.authorImage };
  return (
    <li
      className={`ib-message ${m.mine ? 'is-mine' : ''} ${continued ? 'is-continued' : ''} ${picked ? 'is-picked' : ''}`}
      data-message-id={m.id}
      data-message-mine={m.mine ? '' : undefined}
      onClick={(event) => { if ((event.target as HTMLElement).closest('a, button, textarea') === null) setPicked(!picked); }}
    >
      {/* Like a phone's messages (D-234): yours on the right in the accent, others' on the left under their name. */}
      <Avatar person={author} size={28} className="ib-message-avatar" />
      <div className="ib-message-main">
        <p className={`ib-meta ${continued ? 'sr-only' : ''}`}>
          <span className={`ib-author ${m.mine ? 'sr-only' : ''}`}>{m.authorName}</span>
          {m.mine && <span className="ib-you">You</span>}
          {pending
            ? <span className="ib-time" data-message-pending>Sending…</span>
            : <time dateTime={new Date(m.createdAt).toISOString()} title={fullTime.format(m.createdAt)} className="ib-time">{when(m.createdAt)}</time>}
          {m.editedAt !== null && <span className="ib-edited" data-message-edited>edited</span>}
        </p>
        {m.deleted ? (
          <p className="ib-text ib-deleted" data-message-deleted>Message deleted</p>
        ) : editing ? (
          <Composer
            people={readers}
            meId={meId}
            initial={retry ?? m.body}
            label="Change your message"
            placeholder="Your message"
            submitLabel="Save"
            autoFocus
            onCancel={() => { setEditing(false); setRetry(null); }}
            onSubmit={async (body) => {
              // The new words show at once; refused, the message goes back and the box opens again with them and the reason.
              const before = m;
              setEditing(false);
              setProblem(null);
              onChanged({ ...m, body, editedAt: Date.now() });
              const result = await messagesApi.edit(conversationId, m.id, body);
              if (result.ok) { setRetry(null); onChanged(result.data.message); return null; }
              onChanged(before);
              setRetry(body);
              setEditing(true);
              setProblem(result.message);
              return null;
            }}
          />
        ) : (
          <>
            {(m.body !== '' || m.attachments.length === 0) && <Body body={m.body} people={people} />}
            <AttachmentList attachments={m.attachments} />
          </>
        )}
        {problem !== null && <p role="alert" className="ib-problem">{problem}</p>}
        {!m.deleted && !editing && !pending && (m.mine || m.canDelete) && (
          <div className="ib-message-actions">
            {m.mine && <button type="button" className="ui-btn ui-btn--quiet ui-btn--sm ib-btn" onClick={() => { setEditing(true); }} aria-label="Edit your message">Edit</button>}
            {m.canDelete && (confirming ? (
              <span role="group" aria-label="Confirm deleting this message" className="ib-confirm">
                <button
                  type="button"
                  className="ui-btn ui-btn--danger ui-btn--sm ib-btn"
                  data-confirm-delete-message
                  onClick={() => {
                    // Gone at once; refused, it comes back with the reason.
                    const before = m;
                    setConfirming(false);
                    setProblem(null);
                    onChanged({ ...m, body: '', deleted: true, moderated: !m.mine, canDelete: false, editedAt: null, attachments: [] });
                    void messagesApi.remove(conversationId, m.id).then((result) => {
                      if (result.ok) return;
                      onChanged(before);
                      setProblem(result.message);
                    });
                  }}
                >
                  Delete
                </button>
                <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm ib-btn" onClick={() => { setConfirming(false); }}>Keep</button>
              </span>
            ) : (
              <button
                type="button"
                className="ui-btn ui-btn--quiet ui-btn--sm ib-btn"
                data-delete-message
                onClick={() => { setConfirming(true); }}
                aria-label={m.mine ? 'Delete your message' : `Delete ${m.authorName}’s message`}
              >
                Delete
              </button>
            ))}
          </div>
        )}
      </div>
    </li>
  );
}

/* ── Mentions and comments ──────────────────────────────────────────────── */

function itemWords(item: InboxItem): string {
  switch (item.kind) {
    case 'message-mention': return `${item.authorName} mentioned you in ${
      item.conversationKind === 'group' ? `the group “${item.conversationTitle}”` : item.conversationKind === 'team' ? 'the team chat' : 'your messages'}`;
    case 'comment-mention': return `${item.authorName} mentioned you on “${item.designName}”`;
    case 'comment-on-yours': return `${item.authorName} commented on your design “${item.designName}”`;
  }
}

function MentionsView({ narrow, onBack, onRead, onOpen }: {
  readonly narrow: boolean;
  readonly onBack: () => void;
  readonly onRead: () => void;
  readonly onOpen: (place: Place) => void;
}): React.JSX.Element {
  const [answer, setAnswer] = useState<InboxAnswer | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const marked = useRef(false);
  useEffect(() => { heading.current?.focus(); }, []);
  const ask = useCallback(async () => {
    const result = await messagesApi.inbox();
    if (!result.ok) { setProblem(result.message); return; }
    setProblem(null);
    // What was unread when this view opened stays marked as new while it is open.
    setAnswer((known) => known === null ? result.data : {
      ...result.data,
      items: result.data.items.map((item) => ({ ...item, unread: item.unread || (known.items.find((k) => k.id === item.id)?.unread ?? false) })),
    });
    if (!marked.current && result.data.unread > 0 && document.visibilityState === 'visible') {
      marked.current = true;
      void messagesApi.readInbox().then(() => { onRead(); });
    }
  }, [onRead]);
  usePoll(ask, true);

  return (
    <section className="ib-pane" aria-labelledby="ib-mentions-title" data-inbox-mentions>
      <header className="ib-pane-head">
        {narrow && (
          <button type="button" onClick={onBack} className="ui-btn ui-btn--quiet ib-btn ib-back" data-inbox-back aria-label="Back to conversations">
            <span aria-hidden>‹</span> Back
          </button>
        )}
        <span className="ib-team-mark" aria-hidden>@</span>
        <div className="ib-pane-words">
          <h2 id="ib-mentions-title" className="ib-h2" tabIndex={-1} ref={heading}>Mentions and comments</h2>
          <p className="ib-quiet">Where people mentioned you, and new comments on designs you shared.</p>
        </div>
      </header>
      <div className="ib-scroll ib-feed">
        {answer === null && problem === null && <p className="ib-quiet" role="status">Loading…</p>}
        {problem !== null && <p role="alert" className="ib-problem">{problem}</p>}
        {answer !== null && answer.items.length === 0 && <p className="ib-quiet ib-first" data-no-mentions>Nothing here yet. When someone mentions you or comments on a design you shared, it shows here.</p>}
        {answer !== null && answer.items.length > 0 && (
          <ul className="ib-feed-list">
            {answer.items.map((item) => {
              const href = item.kind === 'message-mention' ? placeUrl({ kind: 'conversation', id: item.conversationId }) : designLink(location.origin, item.ownerId, item.projectId, item.id);
              return (
                <li key={`${item.kind}-${item.id}`}>
                  <a
                    href={href}
                    className={`ib-feed-item ${item.unread ? 'is-unread' : ''}`}
                    data-inbox-item={item.kind}
                    data-mention-link={item.id}
                    onClick={(event) => {
                      if (item.kind !== 'message-mention' || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
                      event.preventDefault();
                      onOpen({ kind: 'conversation', id: item.conversationId });
                    }}
                  >
                    <span className="ib-feed-head">
                      {item.unread && <span className="ib-new-mark">New<span className="sr-only">: </span></span>}
                      <span className="ib-feed-who">{itemWords(item)}</span>
                      <time className="ib-time" dateTime={new Date(item.createdAt).toISOString()}>{when(item.createdAt)}</time>
                    </span>
                    <span className="ib-feed-excerpt">{item.excerpt}</span>
                    <span className="ib-feed-go">{item.kind === 'message-mention' ? 'Open the conversation' : 'Open the design at this comment'}</span>
                  </a>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
