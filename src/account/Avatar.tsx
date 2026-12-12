import { useState } from 'react';
import { avatarSource } from './profileRules';
import { avatarColour, initials } from './identity';

/**
 * A person's avatar (D-204): their picture once they have uploaded one (or
 * Google's, from a Google sign-in), and until then their initials on a calm
 * colour of their own, from their account's id. A picture that does not load
 * falls back to the initials. It only decorates: whatever it sits in says
 * who, in words.
 */
export function Avatar({ person, size = 32, className = '' }: {
  readonly person: { readonly id: string; readonly name: string; readonly email: string; readonly image?: string | null };
  readonly size?: number;
  readonly className?: string;
}): React.JSX.Element {
  const source = avatarSource(person.image ?? null);
  const [failed, setFailed] = useState<string | null>(null);
  const box: React.CSSProperties = { width: size, height: size, minWidth: size };
  if (source !== null && failed !== source) {
    return (
      <img
        src={source}
        alt=""
        aria-hidden
        width={size}
        height={size}
        // Google's picture host is told nothing about the page it is shown on.
        referrerPolicy="no-referrer"
        decoding="async"
        data-avatar="picture"
        onError={() => { setFailed(source); }}
        className={`shrink-0 rounded-full object-cover ${className}`}
        style={{ ...box, outline: '1px solid var(--c-edge, rgba(0,0,0,.12))', outlineOffset: -1 }}
      />
    );
  }
  return (
    <span
      aria-hidden
      data-avatar="initials"
      className={`inline-grid shrink-0 place-items-center rounded-full font-semibold leading-none ${className}`}
      style={{ ...box, background: avatarColour(person.id), color: '#ffffff', fontSize: Math.max(10, Math.round(size * 0.4)) }}
    >
      {initials(person.name, person.email)}
    </span>
  );
}
