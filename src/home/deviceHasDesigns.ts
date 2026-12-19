import { useEffect, useState } from 'react';

/**
 * Whether this browser keeps any designs (D-213 decision 3), for the site's
 * bar signed out: "Your designs" shows only then. Asked only when `ask` is
 * true, and the list's code is fetched then, so the landing page's first
 * chunk does not carry it. Anything unreadable counts as none.
 */
export function useDeviceHasDesigns(ask: boolean): boolean {
  const [has, setHas] = useState(false);
  useEffect(() => {
    if (!ask) return undefined;
    let alive = true;
    void import('@/persist/summaries')
      .then(({ listSummaries }) => listSummaries())
      .then((list) => { if (alive) setHas(list.length > 0); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [ask]);
  return ask && has;
}
