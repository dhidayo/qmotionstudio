import { useEffect, useState } from 'react';
import { isCloudPictureType } from '@/cloud/pictures';

/**
 * A design's picture from the account (D-221), for a card whose device has
 * none: fetched with the person's own sign-in, as an object URL for as long
 * as the card shows, and given back when it goes. A new picture (another
 * hash) is fetched again; the same one comes from the browser's own private
 * copy after the server has checked who is asking (`private, no-cache` with
 * an ETag). Anything that goes wrong leaves the card's drawn shape: the
 * picture is a convenience.
 */
export function useAccountPicture(picture: { readonly address: string; readonly hash: string } | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  const address = picture?.address ?? null;
  const hash = picture?.hash ?? null;
  useEffect(() => {
    setUrl(null);
    if (address === null || (typeof navigator !== 'undefined' && !navigator.onLine)) return undefined;
    const stop = new AbortController();
    let made: string | null = null;
    void (async () => {
      try {
        const response = await fetch(address, { credentials: 'same-origin', signal: stop.signal, headers: { Accept: 'image/webp,image/jpeg,image/png' } });
        const type = (response.headers.get('Content-Type') ?? '').split(';')[0]?.trim() ?? '';
        // Only a picture of the kinds the account keeps; anything else (the page, an error) is left alone.
        if (!response.ok || !isCloudPictureType(type)) return;
        const blob = await response.blob();
        if (stop.signal.aborted) return;
        made = URL.createObjectURL(blob);
        setUrl(made);
      } catch {
        // Offline, or the card went: its drawn shape stays.
      }
    })();
    return () => {
      stop.abort();
      if (made !== null) URL.revokeObjectURL(made);
    };
  }, [address, hash]);
  return url;
}
