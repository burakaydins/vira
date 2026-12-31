import './globals.css';
import type { ReactNode } from 'react';
import vira from './vira.png';

export const metadata = { title: 'Vira' };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="tr">
      <body>
        <header className="sea">
          <a href="/">
            <img src={vira.src} alt="" />
            <span>
              <span className="brand">Vira</span>
              <small>Ekibinin Slack asistanı</small>
            </span>
          </a>
          <svg viewBox="0 0 1200 28" preserveAspectRatio="none" aria-hidden="true">
            <path d="M0 14C100 0 200 0 300 14s200 14 300 0 200-14 300 0 200 14 300 0v14H0Z" />
          </svg>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
