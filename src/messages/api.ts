import {
  MESSAGES_API,
  type ConversationsAnswer, type GroupsAnswer, type InboxAnswer, type InboxItem, type MessagesAnswer, type TeamMessage, type UnreadAnswer,
} from './rules';

/**
 * Team messages' calls (D-206), to the Worker's `/api/team/messages`.
 * Outcomes, never throws: offline and "not on a team" are states the Inbox
 * shows, not errors.
 */

export type MessagesFailure = { readonly ok: false; readonly status: number; readonly code: string; readonly message: string };
export type MessagesOutcome<T> = { readonly ok: true; readonly data: T } | MessagesFailure;

const OFFLINE_WORDS = 'You seem to be offline. Your message is kept here; try again when you are back online.';

async function ask<T>(path: string, options: { readonly method?: string; readonly json?: unknown } = {}): Promise<MessagesOutcome<T>> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return { ok: false, status: 0, code: 'OFFLINE', message: OFFLINE_WORDS };
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (options.json !== undefined) headers['Content-Type'] = 'application/json';
  let response: Response;
  try {
    response = await fetch(`${MESSAGES_API}${path}`, {
      method: options.method ?? 'GET',
      credentials: 'same-origin',
      headers,
      ...(options.json === undefined ? {} : { body: JSON.stringify(options.json) }),
    });
  } catch {
    return { ok: false, status: 0, code: 'UNREACHABLE', message: 'We could not reach the server. Your message is kept here; try again in a moment.' };
  }
  // No Worker in front (plain `npm run dev`): Vite answers with the page.
  if (!(response.headers.get('Content-Type') ?? '').includes('application/json')) {
    return { ok: false, status: response.status, code: 'UNREACHABLE', message: 'Messages are not available here.' };
  }
  let body: Record<string, unknown> = {};
  try { body = await response.json() as Record<string, unknown>; } catch { /* an empty answer */ }
  if (!response.ok) {
    const message = typeof body['message'] === 'string' && body['message'] !== '' ? body['message'] : 'Something went wrong. Try again.';
    return { ok: false, status: response.status, code: typeof body['code'] === 'string' ? body['code'] : '', message };
  }
  return { ok: true, data: body as T };
}

const conversation = (id: string): string => `/conversations/${encodeURIComponent(id)}`;

export const messagesApi = {
  conversations: (): Promise<MessagesOutcome<ConversationsAnswer>> => ask('/conversations'),
  startDirect: (userId: string): Promise<MessagesOutcome<{ id: string }>> => ask('/conversations/direct', { method: 'POST', json: { userId } }),
  messages: (id: string, before?: { readonly at: number; readonly id: string }): Promise<MessagesOutcome<MessagesAnswer>> =>
    ask(`${conversation(id)}/messages${before === undefined ? '' : `?before=${String(before.at)}&beforeId=${encodeURIComponent(before.id)}`}`),
  send: (id: string, body: string, attachmentIds: readonly string[] = []): Promise<MessagesOutcome<{ message: TeamMessage }>> =>
    ask(`${conversation(id)}/messages`, { method: 'POST', json: attachmentIds.length === 0 ? { body } : { body, attachmentIds } }),
  edit: (id: string, messageId: string, body: string): Promise<MessagesOutcome<{ message: TeamMessage }>> =>
    ask(`${conversation(id)}/messages/${encodeURIComponent(messageId)}`, { method: 'PATCH', json: { body } }),
  remove: (id: string, messageId: string): Promise<MessagesOutcome<{ ok: true }>> =>
    ask(`${conversation(id)}/messages/${encodeURIComponent(messageId)}`, { method: 'DELETE' }),
  /** Leaves a group: the caller only (D-227). */
  leave: (id: string): Promise<MessagesOutcome<{ ok: true }>> => ask(`${conversation(id)}/leave`, { method: 'POST' }),
  read: (id: string, upTo: number): Promise<MessagesOutcome<{ ok: true }>> => ask(`${conversation(id)}/read`, { method: 'POST', json: { upTo } }),
  inbox: (): Promise<MessagesOutcome<InboxAnswer>> => ask('/inbox'),
  readInbox: (): Promise<MessagesOutcome<{ ok: true }>> => ask('/inbox/read', { method: 'POST', json: {} }),
  /** Marks one Inbox item read (D-214). */
  readOne: (kind: InboxItem['kind'], id: string): Promise<MessagesOutcome<{ readonly ok: true }>> => ask('/inbox/read-one', { method: 'POST', json: { kind, id } }),
  unread: (): Promise<MessagesOutcome<UnreadAnswer>> => ask('/unread'),
  setEmails: (emails: boolean): Promise<MessagesOutcome<{ emails: boolean }>> => ask('/settings', { method: 'PUT', json: { emails } }),
  /** Groups (D-211): the owner and admins only. */
  groups: (): Promise<MessagesOutcome<GroupsAnswer>> => ask('/groups'),
  createGroup: (name: string, memberIds: readonly string[]): Promise<MessagesOutcome<{ id: string }>> => ask('/groups', { method: 'POST', json: { name, memberIds } }),
  updateGroup: (id: string, change: { readonly name?: string; readonly memberIds?: readonly string[] }): Promise<MessagesOutcome<{ ok: true }>> =>
    ask(`/groups/${encodeURIComponent(id)}`, { method: 'PATCH', json: change }),
  deleteGroup: (id: string): Promise<MessagesOutcome<{ ok: true }>> => ask(`/groups/${encodeURIComponent(id)}`, { method: 'DELETE' }),
};
