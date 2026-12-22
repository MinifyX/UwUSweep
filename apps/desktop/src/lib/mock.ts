/**
 * A pretend Rust side for `pnpm dev` in a plain browser (screenshots, UI
 * work without Tauri). `main.tsx` loads it only in dev and only when the
 * page runs outside Tauri, so it never reaches a build. Every name, path and
 * icon here is made up.
 */

import { emit } from '@tauri-apps/api/event';
import { mockIPC, mockWindows } from '@tauri-apps/api/mocks';
import type { App, AutostartEntry, InstallWatch, Leftover, TrashBatch, WatchStatus } from './api';

/** A flat square icon with a letter, as the real ones arrive: a `data:` URL. */
function icon(fill: string, glyph: string, ink = '#fff') {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect x="4" y="4" width="56" height="56" rx="14" fill="${fill}"/><text x="32" y="43" font-family="sans-serif" font-size="30" font-weight="700" text-anchor="middle" fill="${ink}">${glyph}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

const reg = (key: string) =>
  ({
    kind: 'registry',
    hive: 'HKLM',
    key: `SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${key}`,
    wow64: false,
  }) as const;

const app = (
  id: string,
  name: string,
  publisher: string | null,
  version: string,
  size: number | null,
  installedOn: string,
  extra: Partial<App> = {},
): App => ({
  id,
  name,
  publisher,
  version,
  size,
  installedOn,
  installDir: `C:\\Program Files\\${name}`,
  source: reg(id),
  uninstall: { kind: 'line', line: `"C:\\Program Files\\${name}\\uninstall.exe"` },
  quietUninstall: null,
  wingetId: null,
  needsAdmin: true,
  hints: [],
  ...extra,
});

const APPS: App[] = [
  app('firefly', 'Firefly Browser', 'Firefly Labs', '133.0.2', 268_000_000, '2026-12-02', {
    quietUninstall: { kind: 'line', line: 'uninstall.exe /S' },
  }),
  app(
    'pixelpaint',
    'PixelPaint Studio',
    'Northwind Graphics',
    '5.4.1',
    1_840_000_000,
    '2026-10-17',
  ),
  app('tunebox', 'TuneBox', 'TuneBox AB', '1.2.96', 412_000_000, '2026-11-29', {
    needsAdmin: false,
  }),
  app('notepadx', 'Notepad X', 'Nyu Tools', '8.7.4', 14_600_000, '2026-09-03'),
  app('vidplay', 'VidPlay Media Player', 'Open Media Group', '3.0.21', 168_000_000, '2026-08-21'),
  app('zipper', 'Zipper 24', 'Igor Archive Tools', '24.09', 5_900_000, '2026-07-14'),
  app('chatterly', 'Chatterly', 'Chatterly Inc.', '0.0.312', 356_000_000, '2026-12-14', {
    needsAdmin: false,
  }),
  app('gamelaunch', 'Game Launcher', 'Contoso Games', '2.14.0', 712_000_000, '2026-11-02'),
  app('officepack', 'Office Pack 2026', 'Fabrikam', '16.0.18227', 4_260_000_000, '2026-06-30'),
  app('driverhelp', 'Driver Helper', null, '1.0', null, '2025-12-24'),
  app('calc', 'Taschenrechner', 'Microsoft Corporation', '11.2409.0.0', 31_000_000, '2026-05-11', {
    source: {
      kind: 'store',
      packageFullName: 'Microsoft.WindowsCalculator_11.2409.0.0_x64__8wekyb3d8bbwe',
      packageFamilyName: 'Microsoft.WindowsCalculator_8wekyb3d8bbwe',
    },
    installDir: null,
    needsAdmin: false,
  }),
  app('photon', 'Photon Viewer', 'Photon Team', '4.1', 92_000_000, '2026-04-02'),
];

const ICONS: Record<string, string | null | undefined> = {
  firefly: icon('#ff7a1a', 'F'),
  pixelpaint: icon('#2563eb', 'P'),
  tunebox: icon('#16a34a', '♪'),
  notepadx: icon('#84cc16', 'N', '#14210a'),
  vidplay: icon('#f97316', '▶'),
  zipper: icon('#334155', '7'),
  chatterly: icon('#6366f1', 'C'),
  gamelaunch: icon('#0f172a', 'G'),
  officepack: icon('#dc2626', 'O'),
  driverhelp: null,
  calc: icon('#475569', '='),
  photon: null,
};

const AUTOSTART: AutostartEntry[] = [
  {
    id: 'run:HKCU:Chatterly',
    name: 'Chatterly',
    command: '"C:\\Users\\Nyu\\AppData\\Local\\Chatterly\\Update.exe" --processStart Chatterly.exe',
    place: 'runUser',
    location: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run',
    enabled: true,
    needsAdmin: false,
    exe: 'C:\\Users\\Nyu\\AppData\\Local\\Chatterly\\Update.exe',
    impact: 'high',
  },
  {
    id: 'run:HKCU:TuneBox',
    name: 'TuneBox',
    command: '"C:\\Users\\Nyu\\AppData\\Roaming\\TuneBox\\TuneBox.exe" --autostart --minimized',
    place: 'runUser',
    location: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run',
    enabled: false,
    needsAdmin: false,
    exe: 'C:\\Users\\Nyu\\AppData\\Roaming\\TuneBox\\TuneBox.exe',
    impact: 'medium',
  },
  {
    id: 'run:HKLM:GameLauncher',
    name: 'Game Launcher',
    command: '"C:\\Program Files\\Game Launcher\\launcher.exe" -silent',
    place: 'runMachine',
    location: 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run',
    enabled: true,
    needsAdmin: true,
    exe: 'C:\\Program Files\\Game Launcher\\launcher.exe',
    impact: 'high',
  },
  {
    id: 'startup:user:Zipper.lnk',
    name: 'Zipper',
    command:
      'C:\\Users\\Nyu\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\Zipper.lnk',
    place: 'startupUser',
    location:
      'C:\\Users\\Nyu\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\Zipper.lnk',
    enabled: true,
    needsAdmin: false,
    exe: null,
    impact: 'low',
  },
  {
    id: 'service:FireflyUpdate',
    name: 'Firefly Update Service',
    command: '"C:\\Program Files\\Firefly Browser\\updater.exe" --service',
    place: 'service',
    location: 'HKLM\\SYSTEM\\CurrentControlSet\\Services\\FireflyUpdate',
    enabled: true,
    needsAdmin: true,
    exe: 'C:\\Program Files\\Firefly Browser\\updater.exe',
    impact: 'medium',
  },
  {
    id: 'service:PixelLicense',
    name: 'PixelPaint Licensing',
    command: '"C:\\Program Files\\Common Files\\Northwind\\license.exe"',
    place: 'service',
    location: 'HKLM\\SYSTEM\\CurrentControlSet\\Services\\PixelLicense',
    enabled: false,
    needsAdmin: true,
    exe: 'C:\\Program Files\\Common Files\\Northwind\\license.exe',
    impact: 'low',
  },
  {
    id: 'task:\\OfficePack\\Telemetry',
    name: 'Office Pack Telemetrie',
    command: '"C:\\Program Files\\Office Pack 2026\\telemetry.exe" /daily',
    place: 'scheduledTask',
    location: '\\OfficePack\\Telemetry',
    enabled: true,
    needsAdmin: true,
    exe: 'C:\\Program Files\\Office Pack 2026\\telemetry.exe',
    impact: 'low',
  },
];

const AUTOSTART_ICONS: Record<string, string | null | undefined> = {
  Chatterly: ICONS.chatterly,
  TuneBox: ICONS.tunebox,
  'Game Launcher': ICONS.gamelaunch,
  Zipper: ICONS.zipper,
  'Firefly Update Service': ICONS.firefly,
  'PixelPaint Licensing': ICONS.pixelpaint,
  'Office Pack Telemetrie': ICONS.officepack,
};

const DAY = 86_400;
const now = () => Math.floor(Date.now() / 1000);

let trash: TrashBatch[] = [
  {
    id: 'b-3',
    appName: 'Firefly Browser',
    created: now() - 2 * DAY,
    needsAdmin: false,
    items: [
      {
        kind: 'dir',
        original: 'C:\\Users\\Nyu\\AppData\\Roaming\\Firefly',
        stored: 'system',
        size: 182_000_000,
      },
      {
        kind: 'dir',
        original: 'C:\\Users\\Nyu\\AppData\\Local\\Firefly\\Cache',
        stored: 'system',
        size: 96_000_000,
      },
      {
        kind: 'regKey',
        original: 'HKCU\\Software\\Firefly Labs\\Firefly',
        stored: 'registry/2.json',
      },
    ],
  },
  {
    id: 'b-2',
    appName: 'TuneBox',
    created: now() - 6 * DAY,
    needsAdmin: false,
    items: [
      {
        kind: 'regValue',
        original: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run',
        value: 'TuneBoxHelper',
        stored: 'registry/0.json',
      },
    ],
  },
  {
    id: 'q-1',
    appName: 'Old Game Demo',
    created: now() - 24 * DAY,
    needsAdmin: false,
    items: [
      {
        kind: 'dir',
        original: 'C:\\Users\\Nyu\\Saved Games\\Old Game Demo',
        stored: 'files/0',
        size: 48_000_000,
      },
      {
        kind: 'file',
        original: 'C:\\Users\\Nyu\\Desktop\\Old Game Demo.lnk',
        stored: 'files/1',
        size: 2_000,
      },
    ],
  },
];

const LEFTOVERS: Leftover[] = [
  {
    kind: 'dir',
    path: 'C:\\Users\\Nyu\\AppData\\Roaming\\{name}',
    size: 142_000_000,
    confidence: 'high',
    reason: 'Ordner heißt wie das Programm',
    needsAdmin: false,
  },
  {
    kind: 'dir',
    path: 'C:\\Users\\Nyu\\AppData\\Local\\{name}\\Cache',
    size: 61_000_000,
    confidence: 'high',
    reason: 'Ordner heißt wie das Programm',
    needsAdmin: false,
  },
  {
    kind: 'file',
    path: 'C:\\Users\\Public\\Desktop\\{name}.lnk',
    size: 1_400,
    confidence: 'high',
    reason: 'Verknüpfung auf den alten Ordner',
    needsAdmin: true,
  },
  {
    kind: 'regKey',
    path: 'HKCU\\Software\\{name}',
    confidence: 'high',
    reason: 'Schlüssel heißt wie das Programm',
    needsAdmin: false,
  },
  {
    kind: 'dir',
    path: 'C:\\ProgramData\\{name} Shared',
    size: 3_200_000,
    confidence: 'medium',
    reason: 'Name passt teilweise',
    needsAdmin: true,
  },
];

let watches: InstallWatch[] = [
  {
    id: 'w-2',
    name: 'Photon Viewer',
    created: now() - 3 * DAY,
    appIds: ['photon'],
    items: [
      {
        kind: 'dir',
        path: 'C:\\Program Files\\Photon Viewer',
        size: 92_000_000,
        confidence: 'high',
        reason: 'trace',
        needsAdmin: true,
      },
      {
        kind: 'dir',
        path: 'C:\\Users\\Nyu\\AppData\\Local\\Photon',
        size: 1_200_000,
        confidence: 'high',
        reason: 'trace',
        needsAdmin: false,
      },
      {
        kind: 'regKey',
        path: 'HKCU\\Software\\Photon Team\\Viewer',
        confidence: 'high',
        reason: 'trace',
        needsAdmin: false,
      },
      {
        kind: 'regValue',
        path: 'HKCU\\Software\\Classes\\.raw\\OpenWithProgids',
        value: 'Photon.raw',
        confidence: 'high',
        reason: 'trace',
        needsAdmin: false,
      },
    ],
  },
  {
    id: 'w-1',
    name: 'Zipper 24',
    created: now() - 40 * DAY,
    appIds: ['zipper'],
    items: [
      {
        kind: 'dir',
        path: 'C:\\Program Files\\Zipper 24',
        size: 5_900_000,
        confidence: 'high',
        reason: 'trace',
        needsAdmin: true,
      },
      {
        kind: 'regKey',
        path: 'HKCU\\Software\\Igor Archive Tools',
        confidence: 'high',
        reason: 'trace',
        needsAdmin: false,
      },
    ],
  },
];

let status: WatchStatus = { phase: 'idle' };
const setStatus = (next: WatchStatus) => {
  status = next;
  void emit('install-watch', next);
};

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const appById = (id: unknown) => APPS.find((a) => a.id === id);

/** `?watch=running` starts the page with a watch under way (for screenshots). */
const params = new URLSearchParams(location.search);
if (params.get('watch') === 'running') {
  status = { phase: 'running', setup: 'TuneBoxSetup-1.2.96.exe', auto: true };
}

mockWindows('main');
mockIPC(
  async (cmd, raw) => {
    const args = (raw ?? {}) as Record<string, unknown>;
    switch (cmd) {
      case 'platform_info':
        return {
          os: 'windows',
          elevated: false,
          restorePointSupported: true,
          version: '0.2.0-dev',
        };
      case 'apps_list':
        await wait(300);
        return APPS;
      case 'app_icon':
        return ICONS[String(args.id)] ?? null;
      case 'program_icon': {
        const entry = AUTOSTART.find((e) => e.command === args.command);
        return entry ? (AUTOSTART_ICONS[entry.name] ?? null) : null;
      }
      case 'leftovers_scan': {
        await wait(900);
        const name = appById(args.appId)?.name ?? 'App';
        const found = LEFTOVERS.map((item) => ({
          ...item,
          path: item.path.replace('{name}', name),
        }));
        return args.level === 'deep' ? found : found.filter((item) => item.confidence === 'high');
      }
      case 'uninstall_start':
        await wait(1200);
        return { restorePointError: null };
      case 'trash_put': {
        await wait(500);
        const items = args.items as Leftover[];
        const batch: TrashBatch = {
          id: `b-${Date.now()}`,
          appName: String(args.appName),
          created: now(),
          needsAdmin: false,
          items: items.map((item, n) => ({
            kind: item.kind,
            original: item.path,
            value: item.value,
            size: item.size,
            stored:
              item.kind === 'regKey' || item.kind === 'regValue' ? `registry/${n}.json` : 'system',
          })),
        };
        trash = [batch, ...trash];
        return { batches: [batch], failed: [] };
      }
      case 'trash_list':
        return trash;
      case 'trash_restore':
      case 'trash_purge':
        await wait(400);
        trash = trash.filter((batch) => batch.id !== args.id);
        return cmd === 'trash_restore' ? [] : null;
      case 'trash_cleanup':
        return 0;
      case 'autostart_list':
        await wait(250);
        return AUTOSTART;
      case 'autostart_set': {
        const entry = AUTOSTART.find((e) => e.id === (args.entry as AutostartEntry).id);
        if (entry) entry.enabled = Boolean(args.enabled);
        return null;
      }
      case 'watch_status':
        return status;
      case 'watch_pick': {
        const setup = 'TuneBoxSetup-1.2.96.exe';
        void (async () => {
          setStatus({ phase: 'preparing', setup });
          await wait(1200);
          setStatus({ phase: 'running', setup, auto: true });
          await wait(4000);
          setStatus({ phase: 'finishing', setup });
          await wait(1000);
          const watch: InstallWatch = {
            id: `w-${Date.now()}`,
            name: 'TuneBox',
            created: now(),
            appIds: ['tunebox'],
            items: [
              {
                kind: 'dir',
                path: 'C:\\Users\\Nyu\\AppData\\Roaming\\TuneBox',
                size: 412_000_000,
                confidence: 'high',
                reason: 'trace',
                needsAdmin: false,
              },
              {
                kind: 'regValue',
                path: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run',
                value: 'TuneBox',
                confidence: 'high',
                reason: 'trace',
                needsAdmin: false,
              },
            ],
          };
          watches = [watch, ...watches];
          setStatus({ phase: 'done', watch });
        })();
        return setup;
      }
      case 'watch_finish':
        return watches[0];
      case 'watch_cancel':
        setStatus({ phase: 'idle' });
        return null;
      case 'watches_list':
        return watches;
      case 'watch_delete':
        watches = watches.filter((w) => w.id !== args.id);
        return null;
      default:
        // reveal_path, open_link, log_detail, open_log_folder, trash_reveal, the window
        return null;
    }
  },
  { shouldMockEvents: true },
);
