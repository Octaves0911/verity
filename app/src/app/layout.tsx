import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { SKIN_BOOT_SCRIPT } from '@/lib/skin';
import './globals.css';

export const metadata: Metadata = {
  title: 'Verity',
  description: 'Version control for spreadsheets. Know what changed. Prove it.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    // The skin attribute is set before paint by the script, so it differs from the server HTML.
    <html lang="en" data-skin="halloween" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: SKIN_BOOT_SCRIPT }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
