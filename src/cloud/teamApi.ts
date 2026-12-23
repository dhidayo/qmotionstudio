import { asJson, type CloudOutcome } from './api';
import type { CommentsAnswer, MentionSummary, TeamDesignsAnswer } from './teamDesigns';

/**
 * Team designs' and comments' calls (D-202), to the Worker's `/api/cloud`.
 * Outcomes, never throws, as cloud save's own calls (./api.ts).
 */

const design = (ownerId: string, projectId: string): string => `/team/${encodeURIComponent(ownerId)}/${encodeURIComponent(projectId)}`;

export type NewComment = {
  readonly body: string; readonly parentId?: string | null; readonly sceneIndex: number | null; readonly timeMs: number | null;
  /** Files sent up first (D-234). */
  readonly attachmentIds?: readonly string[];
};

export const teamApi = {
  designs: (): Promise<CloudOutcome<TeamDesignsAnswer>> => asJson<TeamDesignsAnswer>('/team'),
  share: (projectId: string): Promise<CloudOutcome<{ ok: true }>> =>
    asJson<{ ok: true }>(`/projects/${encodeURIComponent(projectId)}/share`, { method: 'POST', json: {} }),
  unshare: (ownerId: string, projectId: string): Promise<CloudOutcome<{ ok: true }>> =>
    asJson<{ ok: true }>(`${design(ownerId, projectId)}/share`, { method: 'DELETE' }),
  mentions: (): Promise<CloudOutcome<{ mentions: MentionSummary[]; unread: number }>> =>
    asJson<{ mentions: MentionSummary[]; unread: number }>('/mentions'),

  comments: (ownerId: string, projectId: string): Promise<CloudOutcome<CommentsAnswer>> =>
    asJson<CommentsAnswer>(`${design(ownerId, projectId)}/comments`),
  addComment: (ownerId: string, projectId: string, comment: NewComment): Promise<CloudOutcome<{ id: string }>> =>
    asJson<{ id: string }>(`${design(ownerId, projectId)}/comments`, { method: 'POST', json: comment }),
  editComment: (ownerId: string, projectId: string, id: string, body: string): Promise<CloudOutcome<{ ok: true }>> =>
    asJson<{ ok: true }>(`${design(ownerId, projectId)}/comments/${encodeURIComponent(id)}`, { method: 'PATCH', json: { body } }),
  deleteComment: (ownerId: string, projectId: string, id: string): Promise<CloudOutcome<{ ok: true }>> =>
    asJson<{ ok: true }>(`${design(ownerId, projectId)}/comments/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  resolve: (ownerId: string, projectId: string, id: string, resolved: boolean): Promise<CloudOutcome<{ ok: true }>> =>
    asJson<{ ok: true }>(`${design(ownerId, projectId)}/comments/${encodeURIComponent(id)}/${resolved ? 'resolve' : 'reopen'}`, { method: 'POST', json: {} }),
  markRead: (ownerId: string, projectId: string, ids: readonly string[]): Promise<CloudOutcome<{ marked: number }>> =>
    asJson<{ marked: number }>(`${design(ownerId, projectId)}/comments/read`, { method: 'POST', json: { ids } }),
};
