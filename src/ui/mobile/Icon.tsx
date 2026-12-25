/**
 * The phone toolbar's icons (D-109): a handful of simple line drawings, drawn
 * here rather than taken from an icon kit (§16 rules out UI kits), at one
 * stroke weight so they read as a set.
 */

const PATHS = {
  designs: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  photo: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15.5 9.5a1.5 1.5 0 1 0 0-.01',
  text: 'M5 6V4h14v2M12 4v16M9 20h6',
  effects: 'M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8zM18 15l.8 2.2L21 18l-2.2.8L18 21l-.8-2.2L15 18l2.2-.8z',
  style: 'M12 3a9 9 0 1 0 0 18c1 0 1.6-.8 1.6-1.6 0-.5-.2-.9-.5-1.2-.3-.3-.5-.7-.5-1.2 0-.9.7-1.6 1.6-1.6H16a5 5 0 0 0 5-5C21 6.6 17 3 12 3zM7.5 12.5h.01M9.5 8h.01M14.5 8h.01',
  add: 'M12 5v14M5 12h14',
  replace: 'M4 8h13l-3-3M20 16H7l3 3',
  motion: 'M3 12c3-6 6-6 9 0s6 6 9 0',
  trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13',
  check: 'M5 12l5 5 9-10',
  copy: 'M8 8h11v11H8zM5 16V5h11',
  edit: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4',
  settings: 'M4 7h10M18 7h2M4 17h4M12 17h8M14 5v4M8 15v4',
  split: 'M12 3v18M7 8l-3 4 3 4M17 8l3 4-3 4',
  music: 'M9 18V6l10-2v12M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM19 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  video: 'M4 6h12v12H4zM16 10l4-2v8l-4-2',
  scene: 'M4 6h16v12H4zM9 6v12M15 6v12',
  undo: 'M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
  redo: 'M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3',
  play: 'M7 4l13 8-13 8z',
  pause: 'M7 4h3v16H7zM14 4h3v16h-3z',
  replay: 'M4.5 14.7A8 8 0 1 0 6.3 6.3L4.2 8.5M4.2 3.5v5h5',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  timeline: 'M4 6h16M4 12h10M4 18h13',
  up: 'M6 15l6-6 6 6',
  down: 'M6 9l6 6 6-6',
  menu: 'M4 7h16M4 12h16M4 17h16',
  // Home (D-213, D-217): the way back to all your designs.
  home: 'M4 10.5L12 4l8 6.5M6.5 9v11h4v-5.5h3V20h4V9',
  background: 'M4 5h16v14H4zM4 12l7-7M4 19l14-14M11 19l9-9M17 19l3-3',
  // The add bar's newer things (D-153).
  shape: 'M3 20l5.5-9 5.5 9zM13 8.5a4 4 0 1 0 8 0 4 4 0 1 0-8 0',
  sticker: 'M4 4h11l5 5v11H4zM15 4v5h5M8.5 14c.9 1.3 2.1 2 3.5 2s2.6-.7 3.5-2M9 10.5h.01M14 10.5h.01',
  number: 'M10 4L8 20M16 4l-2 16M5 9h15M4 15h15',
  sound: 'M4 9h4l5-4v14l-5-4H4zM16.5 9.5a3.5 3.5 0 0 1 0 5M19 7a7 7 0 0 1 0 10',
  // Record a voice-over (D-240): a microphone on its stand.
  mic: 'M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM6 11a6 6 0 0 0 12 0M12 17v4M9 21h6',
  left: 'M15 6l-6 6 6 6',
  right: 'M9 6l6 6-6 6',
  // + Sound's "Upload your own sound or music" (D-163).
  upload: 'M12 15V4M7.5 8.5L12 4l4.5 4.5M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4',
  // Elements (D-167): the design's pieces, stacked; and the logo among them.
  layers: 'M12 4l8 4-8 4-8-4zM4 12l8 4 8-4M4 16l8 4 8-4',
  logo: 'M5 5h14v14H5zM9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
  // Every window's and sheet's close (D-178): one drawn cross, not a typed ✕.
  close: 'M6 6l12 12M18 6L6 18',
  // Pace beside Play (D-183): a dial, its needle part way round.
  pace: 'M4 17a8 8 0 1 1 16 0M12 17l3.5-4.5',
  // Comments on a team design (D-202): a speech bubble.
  comment: 'M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H10l-5 4v-4H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z',
  // Share with the team (D-205): two people; shared, with a tick beside them.
  team: 'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 19c.8-3 3-4.6 6-4.6s5.2 1.6 6 4.6M16 5.4a3 3 0 0 1 0 5.4M18 14.6c1.5.6 2.5 2 3 4.4',
  teamShared: 'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 19c.8-3 3-4.6 6-4.6s5.2 1.6 6 4.6M15.5 9.5l2 2 4-4.5',
  // A private note (D-210): only you can see it.
  lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 22 }: { name: IconName; size?: number }): React.JSX.Element {
  const filled = name === 'play' || name === 'pause';
  return (
    <svg
      aria-hidden
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={filled ? 0 : 1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
