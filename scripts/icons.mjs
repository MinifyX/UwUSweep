// Regenerates the desktop icons from brand/:
//
//   node scripts/icons.mjs
//
// The taskbar, the window, the setup and Linux menus get the trash can sticker without the tile:
// brand/uwusweep-taskbar-icon.svg on a transparent background. The macOS icon.icns and the
// Square*/StoreLogo tiles come from the app icon, brand/uwusweep-app-icon.svg, like the website
// and GitHub. Both come from UwUSuite-Design brand/app-icons-v2.
// shortcut: no simplified 16/24 px cut yet, add one when app-icons-v2 ships them.

import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const desktop = join(root, 'apps/desktop');
const icons = join(desktop, 'src-tauri/icons');
const TILE_FILES = [
  'icon.icns',
  'StoreLogo.png',
  ...[30, 44, 71, 89, 107, 142, 150, 284, 310].map((n) => `Square${n}x${n}Logo.png`),
];
const DESKTOP_FILES = [
  'icon.ico',
  'icon.png',
  '32x32.png',
  '64x64.png',
  '128x128.png',
  '128x128@2x.png',
];
function render(svg) {
  const out = mkdtempSync(join(tmpdir(), 'uwusweep-icons-'));
  execFileSync('pnpm', ['tauri', 'icon', join(root, 'brand', svg), '-o', out], {
    cwd: desktop,
    stdio: 'ignore',
    shell: process.platform === 'win32',
  });
  return out;
}

const app = render('uwusweep-app-icon.svg');
const large = render('uwusweep-taskbar-icon.svg');
try {
  for (const file of TILE_FILES) copyFileSync(join(app, file), join(icons, file));
  for (const file of DESKTOP_FILES) copyFileSync(join(large, file), join(icons, file));
} finally {
  for (const dir of [app, large]) rmSync(dir, { recursive: true, force: true });
}
