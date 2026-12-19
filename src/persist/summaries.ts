// TEMPORARY stand-in until the foundations branch merges (D-214 replaces this file).
import type { Project } from '@/document/types';
import { listProjects } from './db';

export type DesignSummary = {
  readonly id: string;
  readonly name: string;
  readonly mode: Project['mode'];
  readonly aspect: Project['aspect'];
  readonly scenes: number;
  readonly createdAt: number;
  readonly savedAt: number;
  readonly picture?: { readonly type: string; readonly bytes: ArrayBuffer; readonly at: number };
};

export async function listSummaries(): Promise<DesignSummary[]> {
  const stored = await listProjects();
  return stored.map(({ project, savedAt }) => ({
    id: project.id, name: project.name, mode: project.mode, aspect: project.aspect,
    scenes: project.scenes.length, createdAt: project.createdAt, savedAt,
  }));
}
