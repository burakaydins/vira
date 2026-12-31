import './globals.css';
import type { ReactNode } from 'react';

export const metadata = { title: 'Vira ayarları' };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="tr">
      <body>
        <main>{children}</main>
      </body>
    </html>
  );
}
