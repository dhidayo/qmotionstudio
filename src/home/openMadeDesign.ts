import { SCHEMA_VERSION, type Project } from '@/document/types';
import { writeLastOpened, writeProject } from '@/persist/db';
import { designHref } from './designs';

/**
 * A design picked in "Describe your design" on Home (D-241), opened as the
 * studio menu opens one (src/ai/AiDesignHost.tsx): saved to this device as a
 * new design, made the last one opened, then opened in the studio by its
 * address. Home has no open design of its own to save first.
 */
export async function openMadeDesign(
  project: Project,
  go: (href: string) => void = (href) => { location.assign(href); },
): Promise<void> {
  await writeProject({ schemaVersion: SCHEMA_VERSION, project });
  await writeLastOpened(project.id);
  go(designHref(project.id));
}
