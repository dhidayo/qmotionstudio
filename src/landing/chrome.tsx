import { useCallback, useEffect, useState } from 'react';
import { applyThemeChoice, followSystemTheme, readThemeChoice, resolveTheme, type Theme } from '@/entry/theme';

/**
 * The pieces the landing page and the legal pages share (D-175, D-194): the
 * mark and the theme button. Kept apart from Landing.tsx so a legal page
 * draws them without the landing page's code.
 */

function useTheme(): [Theme, () => void] {
  const [theme, setTheme] = useState<Theme>(() => resolveTheme(readThemeChoice()));
  useEffect(() => followSystemTheme(setTheme), []);
  const toggle = useCallback(() => { setTheme(applyThemeChoice(theme === 'dark' ? 'light' : 'dark')); }, [theme]);
  return [theme, toggle];
}

export function ThemeButton({ className = '' }: { className?: string }): React.JSX.Element {
  const [theme, toggle] = useTheme();
  const next = theme === 'dark' ? 'light' : 'dark';
  return (
    <button type="button" onClick={toggle} aria-label={`Switch to ${next} theme`} title={`Switch to ${next} theme`} className={`lp-iconbtn ${className}`}>
      {theme === 'dark' ? (
        <svg aria-hidden width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round">
          <circle cx="12" cy="12" r="4.2" />
          <path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6" />
        </svg>
      ) : (
        <svg aria-hidden width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">
          <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" />
        </svg>
      )}
    </button>
  );
}

export function Mark({ size = 28 }: { size?: number }): React.JSX.Element {
  return <img src="/stovida-icon.svg" alt="" width={size} height={size} className="lp-mark" />;
}

