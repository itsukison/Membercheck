'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { CalendarDays, ChartNoAxesColumn, ChevronDown, Camera, House, LogOut, Users } from 'lucide-react';
import { AuthProvider, useAuth } from '@/lib/AuthContext';
import { Avatar, Wordmark } from '@/components/studio';

const navigation = [
  { label: 'Home', href: '/dashboard', icon: House },
  { label: 'Calendar', href: '/overview', icon: CalendarDays },
  { label: 'Bookings', href: '/bookings', icon: Camera },
  { label: 'Team', href: '/admin/members', icon: Users },
  { label: 'Analytics', href: '/analytics', icon: ChartNoAxesColumn, requiresFinances: true },
];

export default function PortalLayout({ children }: { children: React.ReactNode }) {
  return <AuthProvider><PortalShell>{children}</PortalShell></AuthProvider>;
}

function PortalShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { member, loading, signOut } = useAuth();
  const [open, setOpen] = useState(false);
  const account = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function dismiss(event: PointerEvent) {
      if (!account.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, []);

  if (loading || !member) return <div className="min-h-dvh grid place-content-center"><Wordmark/></div>;
  return (
    <div className="portal">
      <header className="topbar">
        <Link href="/dashboard" className="justify-self-start"><Wordmark/></Link>
        <nav aria-label="Studio" className="dock">
          {navigation.filter(item => !item.requiresFinances || member.canViewFinances).map(({ label, href, icon: Icon }) => (
            <Link href={href} key={href} aria-current={pathname.startsWith(href) ? 'page' : undefined}>
              <Icon size={17}/>{label}
            </Link>
          ))}
        </nav>
        <div ref={account} className="relative justify-self-end" onKeyDown={e => { if (e.key === 'Escape') setOpen(false); }}>
          <button className="account" aria-expanded={open} aria-label="Account menu" onClick={() => setOpen(!open)}>
            <Avatar name={member.name} color={member.color}/><ChevronDown size={15}/>
          </button>
          {open && <div className="popover account-menu">
            <strong>{member.name}</strong><p className="muted text-xs">{member.role}</p>
            <button onClick={() => signOut()}><LogOut size={15}/> Sign out</button>
          </div>}
        </div>
      </header>
      <main className={pathname === '/overview' ? 'calendar-page' : 'page'} key={pathname}>{children}</main>
    </div>
  );
}
