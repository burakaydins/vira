import './globals.css';
import type { ReactNode } from 'react';
import vira from './vira.png';

export const metadata = { title: 'Vira' };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="tr">
      <body>
        <header className="bar">
          <a href="/">
            <img src={vira.src} alt="" />
            Vira
          </a>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
