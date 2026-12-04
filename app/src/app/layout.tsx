import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
// Fonts are bundled with the app (no request to a font service): Inter for text, Space Grotesk
// for the wordmark and headings, JetBrains Mono for figures. All SIL Open Font License.
import '@fontsource-variable/inter';
import '@fontsource-variable/space-grotesk';
import '@fontsource-variable/jetbrains-mono';
import { HauntOverlay } from '@/components/Haunting';
import { THEME_BOOT_SCRIPT } from '@/lib/skin';
import './globals.css';

export const metadata: Metadata = {
  title: 'Verity',
  description: 'Version control for spreadsheets. Know what changed. Prove it.',
};

export const viewport: Viewport = {
  themeColor: [{ color: '#0c0a18' }],
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    // Halloween Night by default; the boot script switches to Daylight before paint if chosen,
    // so the attribute can differ from the server's HTML.
    <html lang="en" data-theme="night" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
      </head>
      <body>
        {children}
        <HauntOverlay />
      </body>
    </html>
  );
}
