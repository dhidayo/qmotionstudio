import { SCHEMA_VERSION } from '@/document/types';
import { readProjectFile } from '@/persist/projectFile';
import { writeFont, writeLastOpened, writeMedia, writeProject } from '@/persist/db';

/**
 * Home's "Open design file…" (D-213, D-216): a design file chosen here,
 * where the person pressed the button (a file picker needs that press on
 * this page), saved to this device as the studio's own Open does
 * (src/ui/projects/useProjectFile.tsx): its photos, clips and tracks, its
 * uploaded fonts, then the design as a copy of its own with a new id, so
 * opening the same file twice never overwrites anything. The studio then
 * opens it by its address. Reading the file is the studio's own code
 * (src/persist/projectFile.ts), which needs neither the editor nor its stores.
 *
 * The fonts are written to the device only; the studio loads every uploaded
 * font from there when it starts, so nothing is registered on this page.
 */
export async function openDesignFile(file: Blob): Promise<{ readonly id: string; readonly name: string }> {
  const { project, media, fonts } = await readProjectFile(file);
  for (const font of fonts) await writeFont(font);
  for (const item of media) await writeMedia(item);
  const opened = { ...project, id: `prj_${crypto.randomUUID().slice(0, 8)}`, updatedAt: Date.now() };
  await writeProject({ schemaVersion: SCHEMA_VERSION, project: opened });
  await writeLastOpened(opened.id);
  return { id: opened.id, name: opened.name };
}
