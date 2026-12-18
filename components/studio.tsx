import { swatch } from '@/lib/calendar';
import { Aperture } from 'lucide-react';

export function Wordmark() {
  return <span className="wordmark">
    <span className="mark" aria-hidden="true"><i/><i/><i><Aperture size={17}/></i></span>
    Studio Internal
  </span>;
}

export function Avatar({ name, color }: { name: string; color?: string }) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('');
  return <span className="avatar" aria-hidden="true" style={{ '--swatch': color && swatch(color) } as React.CSSProperties}>{initials}</span>;
}
