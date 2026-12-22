/**
 * The shell's line icons (D-229): one stroke weight, drawn on a 24-unit grid,
 * always beside a visible label or inside a control with its own name, so
 * each is decoration only.
 */

type IconProps = { readonly size?: number };

function Glyph({ size = 20, children }: IconProps & { readonly children: React.ReactNode }): React.JSX.Element {
  return (
    <svg aria-hidden width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="sh-icon">
      {children}
    </svg>
  );
}

export function HomeIcon(props: IconProps): React.JSX.Element {
  return <Glyph {...props}><path d="M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z" /></Glyph>;
}

export function DesignsIcon(props: IconProps): React.JSX.Element {
  return <Glyph {...props}><rect x="4" y="4" width="7" height="7" rx="1.5" /><rect x="13" y="4" width="7" height="7" rx="1.5" /><rect x="4" y="13" width="7" height="7" rx="1.5" /><rect x="13" y="13" width="7" height="7" rx="1.5" /></Glyph>;
}

export function InboxIcon(props: IconProps): React.JSX.Element {
  return (
    <Glyph {...props}>
      <path d="M3.5 13.5 6 5.8A1.6 1.6 0 0 1 7.5 4.7h9a1.6 1.6 0 0 1 1.5 1.1l2.5 7.7" />
      <path d="M3.5 13.5V18a1.5 1.5 0 0 0 1.5 1.5h14a1.5 1.5 0 0 0 1.5-1.5v-4.5h-5l-1.3 2.2h-4.4l-1.3-2.2z" />
    </Glyph>
  );
}

export function TeamIcon(props: IconProps): React.JSX.Element {
  return <Glyph {...props}><circle cx="9" cy="8.5" r="3" /><path d="M3.5 19c.6-3 2.8-4.6 5.5-4.6s4.9 1.6 5.5 4.6" /><circle cx="16.5" cy="9" r="2.4" /><path d="M15.8 14.5c2.3.1 4 1.5 4.6 4" /></Glyph>;
}

export function PlusIcon(props: IconProps): React.JSX.Element {
  return <Glyph {...props}><path d="M12 5v14M5 12h14" /></Glyph>;
}

export function SearchIcon(props: IconProps): React.JSX.Element {
  return <Glyph {...props}><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4 4" /></Glyph>;
}

export function HelpIcon(props: IconProps): React.JSX.Element {
  return <Glyph {...props}><circle cx="12" cy="12" r="8.5" /><path d="M9.6 9.4a2.5 2.5 0 0 1 4.8.9c0 1.7-2.4 2.1-2.4 3.6" /><path d="M12 17h.01" /></Glyph>;
}

export function UpgradeIcon(props: IconProps): React.JSX.Element {
  return <Glyph {...props}><path d="M12 19V6M6.5 11.5 12 6l5.5 5.5" /></Glyph>;
}

export function PlanIcon(props: IconProps): React.JSX.Element {
  return <Glyph {...props}><rect x="3.5" y="6" width="17" height="12" rx="2" /><path d="M3.5 10h17M7 14.5h3" /></Glyph>;
}

export function PersonIcon(props: IconProps): React.JSX.Element {
  return <Glyph {...props}><circle cx="12" cy="8.5" r="3.5" /><path d="M5 20c.8-3.6 3.6-5.6 7-5.6s6.2 2 7 5.6" /></Glyph>;
}

export function ImageIcon(props: IconProps): React.JSX.Element {
  return <Glyph {...props}><rect x="4" y="4" width="16" height="16" rx="2.5" /><circle cx="9.5" cy="9.5" r="1.6" /><path d="m5 17 4.5-4.5 3.5 3.5 2.5-2.5L20 18" /></Glyph>;
}

export function VideoIcon(props: IconProps): React.JSX.Element {
  return <Glyph {...props}><rect x="3.5" y="6" width="12.5" height="12" rx="2.5" /><path d="m16 10.5 4.5-2.5v8l-4.5-2.5z" /></Glyph>;
}

export function FileIcon(props: IconProps): React.JSX.Element {
  return <Glyph {...props}><path d="M7 3.5h6.5L18 8v11.5a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1z" /><path d="M13.5 3.5V8H18" /></Glyph>;
}

/** Fold the sidebar to a rail, or open it out: the arrow points the way it will go. */
export function FoldIcon({ open, ...props }: IconProps & { readonly open: boolean }): React.JSX.Element {
  return <Glyph {...props}><rect x="4" y="4.5" width="16" height="15" rx="2.5" /><path d="M9.5 4.5v15" />{open ? <path d="m15.5 10-2 2 2 2" /> : <path d="m13.5 10 2 2-2 2" />}</Glyph>;
}
