'use client';

import { useEffect, useRef } from 'react';
import { X, type LucideIcon } from 'lucide-react';

type Props = {
  title: string;
  children: React.ReactNode;
  close: () => void;
  busy?: boolean;
  icon: LucideIcon;
  color: string;
  context?: string;
};

export function Dialog({ title, children, close, busy, icon: Icon, color, context }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return (
    <dialog ref={ref} aria-label={title} style={{ '--swatch': color } as React.CSSProperties}
      onCancel={e => { e.preventDefault(); if (!busy) close(); }}
      onClick={e => { if (e.target === e.currentTarget && !busy) close(); }}>
      <div className="dialog-inner">
        <header className="tile swatch-heading">
          <div className="swatch-top">
            <Icon size={19}/><span>{context}</span>
            <button type="button" className="icon-button" aria-label="Close" disabled={busy} onClick={close}><X size={17}/></button>
          </div>
          <h2>{title}</h2>
        </header>
        <div className="dialog-body">{children}</div>
      </div>
    </dialog>
  );
}
