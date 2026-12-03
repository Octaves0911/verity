// Copies the synthetic sample workbooks into public/ so the app can offer "Try the sample model".
import { copyFileSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const from = join(here, '..', '..', 'samples');
const to = join(here, '..', 'public', 'samples');
mkdirSync(to, { recursive: true });
for (const name of readdirSync(from)) {
  if (name.endsWith('.xlsx')) copyFileSync(join(from, name), join(to, name));
}
