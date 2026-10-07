"use client";

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useFPL } from '@/lib/use-fpl-data';
import { ThemeToggle } from '@/components/ThemeToggle';
import { Icon, type IconName } from '@/components/Icon';

const items: { href: string; label: string; icon: IconName }[] = [
  { href: '/', label: 'Dashboard', icon: 'grid' },
  { href: '/optimizer', label: 'Optimizer', icon: 'sliders' },
  { href: '/players', label: 'Players', icon: 'squad' },
  { href: '/fixtures', label: 'Fixtures', icon: 'calendar' },
  { href: '/live', label: 'Live', icon: 'live' },
];

export default function Navigation() {
  const pathname = usePathname();
  const { loading, error, lastUpdated } = useFPL();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  useEffect(() => { setOpen(false); }, [pathname]);
  useEffect(() => {
    document.body.style.overflow = open ? 'hidden' : '';
    if (open) dialog.current?.querySelector<HTMLButtonElement>('button')?.focus();
    return () => { document.body.style.overflow = ''; };
  }, [open]);
  const links = () => items.map(item => (
    <Link key={item.href} href={item.href} onClick={() => setOpen(false)} aria-current={(item.href === '/' ? pathname === '/' : pathname.startsWith(item.href)) ? 'page' : undefined} className="rail-link">
      <Icon name={item.icon} />{item.label}<Icon name="chevron" size={14} className="rail-chevron" />
    </Link>
  ));
  const brand = <Link href="/" className="brand"><span className="brand-mark"><Icon name="grid" size={21} /></span><span>FPL<span className="brand-tail">GRID</span></span></Link>;
  const close = () => { setOpen(false); trigger.current?.focus(); };
  return <>
    <a className="skip-link" href="#main-content">Skip to main content</a>
    <aside className="app-rail">
      {brand}
      <p className="rail-caption">YOUR FPL WORKSPACE</p>
      <nav aria-label="Main navigation">{links()}</nav>
      <div className="rail-note"><span className="tiny-label">A little more clarity.</span><p>Better decisions,<br />one gameweek at a time.</p><div className="rail-pitch" aria-hidden="true"><span /></div></div>
      <div className="rail-bottom">
        <div className="rail-status"><span className={`status-dot ${error ? 'bg-[var(--danger)]' : 'bg-[var(--success)]'}`} /><span>{error ? 'ERR' : loading ? 'SYNC' : 'LIVE'}</span><span className="ml-auto">FPL data</span></div>
        {lastUpdated && <p className="rail-sync">Synced {lastUpdated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</p>}
        <div className="rail-preferences"><span>Appearance</span><ThemeToggle /></div>
      </div>
    </aside>
    <header className="mobile-header">{brand}<button ref={trigger} className="icon-button" aria-label="Toggle menu" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name={open ? 'close' : 'menu'} /></button></header>
    {open && <div ref={dialog} role="dialog" aria-modal="true" aria-label="Navigation menu" className="mobile-drawer" onKeyDown={event => {
      if (event.key === 'Escape') close();
      if (event.key === 'Tab') {
        const focusable = dialog.current?.querySelectorAll<HTMLElement>('a, button');
        if (!focusable?.length) return;
        const first = focusable[0], last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    }}>
      <div className="mobile-drawer-heading"><span className="tiny-label">YOUR WORKSPACE</span><button className="icon-button" aria-label="Close menu" onClick={close}><Icon name="close" /></button></div>
      <nav aria-label="Mobile navigation">{links()}</nav><div className="rail-preferences"><span>Appearance</span><ThemeToggle /></div>
    </div>}
  </>;
}
