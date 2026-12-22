import { StrictMode, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@/styles/index.css';
import { FolderRail } from '@/library/FolderRail';
import { MoveToFolderDialog, type MoveDesign } from '@/library/MoveToFolderDialog';
import { filterByFolder, folderCounts, folderIndex, folderOf, itemKey, type FolderDesign, type FolderView } from '@/library/folderRules';
import { useFolderSync, useFolders } from '@/library/folders';
import { useLayout } from '@/ui/shell/useLayout';

/*
 * The folders' parts on a page of their own (D-224), for the Playwright spec
 * (tests/visual/folders.spec.ts) until the designs library (/designs) is
 * built: the rail or the phone's picker, a few designs filtered by the
 * chosen folder, and "Move to folder…" on each. The designs are fixed here;
 * the folders come from `/api/folders`, which the spec stands in for
 * (tests/support/fakeFolders.ts). Served by the dev server only.
 */

type Design = MoveDesign & { readonly ownerName: string };

const ME = 'me';
const DESIGNS: readonly Design[] = [
  { ownerId: ME, ownerName: 'You', projectId: 'poster', name: 'Summer poster', onTeam: false, saved: true },
  { ownerId: ME, ownerName: 'You', projectId: 'reel', name: 'Product reel', onTeam: true, saved: true },
  { ownerId: ME, ownerName: 'You', projectId: 'menu', name: 'Café menu board', onTeam: false, saved: true },
  { ownerId: ME, ownerName: 'You', projectId: 'local', name: 'Only on this device', onTeam: false, saved: false },
  { ownerId: 'ada', ownerName: 'Ada Example', projectId: 'teaser', name: 'Launch teaser', onTeam: true, saved: true },
  { ownerId: 'ada', ownerName: 'Ada Example', projectId: 'flyer', name: 'Open day flyer', onTeam: true, saved: true },
];

const describe = (d: Design): FolderDesign => ({ ownerId: d.ownerId, projectId: d.projectId, onTeam: d.onTeam });

/** A design filed in a Team folder here has been shared by it (the real library asks the team's designs again). */
const sharedBy = (designs: readonly Design[], index: ReturnType<typeof folderIndex>): Design[] =>
  designs.map((d) => (d.onTeam || !index.team.has(itemKey(d.ownerId, d.projectId)) ? d : { ...d, onTeam: true }));

function Harness(): React.JSX.Element {
  useFolderSync(true);
  const phone = useLayout() === 'phone';
  const data = useFolders((s) => s.data);
  const [view, setView] = useState<FolderView>(null);
  const [moving, setMoving] = useState<Design | null>(null);
  const [said, setSaid] = useState('');
  const index = useMemo(() => folderIndex(data), [data]);
  const designs = useMemo(() => sharedBy(DESIGNS, index), [index]);
  const shown = filterByFolder(designs, view, index, describe);
  const counts = useMemo(() => folderCounts(designs, index, describe), [designs, index]);
  const folderName = (d: Design): string[] => {
    const names: string[] = [];
    const p = folderOf(index, 'personal', describe(d));
    const t = folderOf(index, 'team', describe(d));
    const pn = data?.personal.folders.find((f) => f.id === p)?.name;
    const tn = data?.team?.folders.find((f) => f.id === t)?.name;
    if (pn !== undefined) names.push(pn);
    if (tn !== undefined) names.push(`Team: ${tn}`);
    return names;
  };

  return (
    <div className="min-h-dvh bg-bg text-ink">
      <header className="glass-bar flex items-center gap-3 px-4 py-3">
        <h1 className="font-headline text-[18px] font-bold">Your designs</h1>
      </header>
      <div className={phone ? 'flex flex-col gap-3 px-4 py-3' : 'flex gap-6 px-6 py-5'}>
        <aside className={phone ? '' : 'w-60 shrink-0'}>
          <FolderRail view={view} onView={setView} counts={counts} />
        </aside>
        <main className="min-w-0 flex-1">
          <p role="status" className="mb-2 min-h-5 text-[13px] text-ink-muted">{said}</p>
          <ul className={`grid gap-3 ${phone ? 'grid-cols-1' : 'grid-cols-3'}`} data-designs>
            {shown.map((d) => (
              <li key={`${d.ownerId}/${d.projectId}`} className="ui-card flex flex-col gap-2 p-3" data-design={d.projectId}>
                <div className="ui-card-ground grid h-24 place-items-center rounded-lg text-[12px] text-ink-faint">{d.onTeam ? 'Shared with your team' : 'Yours'}</div>
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[14px] font-semibold">{d.name}</p>
                    <p className="truncate text-[12px] text-ink-muted">{d.ownerName}{folderName(d).length > 0 ? ` · ${folderName(d).join(' · ')}` : ''}</p>
                  </div>
                  <button type="button" className={`ui-btn ui-btn--secondary shrink-0 px-3 ${phone ? 'min-h-11 text-[14px]' : 'min-h-8 text-[12.5px]'}`} onClick={() => { setMoving(d); }}>
                    Move to folder…<span className="sr-only"> “{d.name}”</span>
                  </button>
                </div>
              </li>
            ))}
          </ul>
          {shown.length === 0 ? <p className="ui-empty py-10 text-center text-[13px] text-ink-muted">No designs in this folder yet.</p> : null}
        </main>
      </div>
      {moving !== null ? <MoveToFolderDialog design={moving} onClose={() => { setMoving(null); }} onMoved={setSaid} /> : null}
    </div>
  );
}

const host = document.getElementById('root');
if (host !== null) createRoot(host).render(<StrictMode><Harness /></StrictMode>);
