/**
 * The Rust side, typed: one function per `#[tauri::command]` in
 * `src-tauri/src/lib.rs`, and the shapes of `uwusweep-core`'s model as they
 * arrive as JSON (camelCase). Errors arrive as plain strings; `"cancelled"`
 * means the user said no to the admin prompt or closed the uninstaller.
 */

import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { locale } from './i18n';

export type Command = { kind: 'line'; line: string } | { kind: 'argv'; argv: string[] };

export type Source =
  | { kind: 'registry'; hive: string; key: string; wow64: boolean; msiProductCode?: string | null }
  | { kind: 'store'; packageFullName: string; packageFamilyName: string }
  | { kind: 'macApp'; bundlePath: string; bundleId?: string | null }
  | { kind: 'package'; manager: 'dpkg' | 'pacman' | 'rpm'; name: string }
  | { kind: 'flatpak'; appId: string; user: boolean }
  | { kind: 'snap'; name: string };

export type SourceKind = Source['kind'];

export type App = {
  id: string;
  name: string;
  publisher?: string | null;
  version?: string | null;
  installDir?: string | null;
  size?: number | null;
  /** YYYY-MM-DD. */
  installedOn?: string | null;
  source: Source;
  uninstall?: Command | null;
  quietUninstall?: Command | null;
  wingetId?: string | null;
  needsAdmin: boolean;
  hints: string[];
};

export type ScanLevel = 'safe' | 'deep';
export type Confidence = 'high' | 'medium';
export type ItemKind = 'file' | 'dir' | 'regKey' | 'regValue';

export type Leftover = {
  kind: ItemKind;
  path: string;
  value?: string | null;
  size?: number | null;
  confidence: Confidence;
  reason: string;
  needsAdmin: boolean;
};

export type AutostartPlace =
  | 'runUser'
  | 'runMachine'
  | 'startupUser'
  | 'startupCommon'
  | 'launchAgentUser'
  | 'launchAgentSystem'
  | 'launchDaemon'
  | 'xdg'
  | 'systemdUser'
  | 'service'
  | 'scheduledTask';

// --- Autostart (sweep-autostart) ---

/** How much an entry slows down the start; the list comes high first. */
export type AutostartImpact = 'high' | 'medium' | 'low';

export type AutostartEntry = {
  id: string;
  /** The program's name (macOS: the app's, else the job label). */
  name: string;
  command: string;
  place: AutostartPlace;
  /** Path or registry location / task path, for the tech details. */
  location: string;
  enabled: boolean;
  needsAdmin: boolean;
  /** The program file (or Windows `.lnk`) for the icon; null when not found. */
  exe?: string | null;
  impact: AutostartImpact;
};

// --- Install watch -------------------------------------------------------
// A setup opened through UwUSweep (Explorer's "Install with UwUSweep", Open
// with, a file argument, a second start, a drop on the window, or
// `api.watchPick`) is watched by itself: snapshot, the setup runs, snapshot
// again once it has exited. Rust sends every change as `install-watch`.

/** What an install watch recorded. Leftovers from it carry `reason: 'trace'`. */
export type InstallWatch = {
  id: string;
  /** The app the install added, else the setup's file name. */
  name: string;
  /** Seconds since the epoch. */
  created: number;
  appIds: string[];
  items: Leftover[];
};

export type WatchStatus =
  | { phase: 'idle' }
  /** The snapshot before; the setup starts after it. */
  | { phase: 'preparing'; setup: string }
  /** `auto`: ends when the setup exits; otherwise the user ends it with `watchFinish`. */
  | { phase: 'running'; setup: string; auto: boolean }
  /** The snapshot after. */
  | { phase: 'finishing'; setup: string }
  | { phase: 'done'; watch: InstallWatch }
  /** `error` is `'cancelled'` when the admin prompt was declined. */
  | { phase: 'failed'; setup: string; error: string };

export const watchApi = {
  /** The current state, for a page that (re)loads while a watch runs. */
  watchStatus: () => invoke<WatchStatus>('watch_status'),
  /** File dialog, then starts the watch; `null` when the dialog was closed. */
  watchPick: () => invoke<string | null>('watch_pick'),
  /** Ends a running watch now (needed when `auto` is false). */
  watchFinish: () => invoke<InstallWatch>('watch_finish'),
  /** Drops the running watch or the last result; the setup keeps running. */
  watchCancel: () => invoke<void>('watch_cancel'),
  watchesList: () => invoke<InstallWatch[]>('watches_list'),
  watchDelete: (id: string) => invoke<void>('watch_delete', { id }),
  /** Every status change; call the returned function to stop listening. */
  onInstallWatch: (handler: (status: WatchStatus) => void): Promise<UnlistenFn> =>
    listen<WatchStatus>('install-watch', (event) => handler(event.payload)),
};

/** @deprecated 0.1's manual recording; goes with `views/Traces.tsx`. */
export type Trace = InstallWatch;

/** @deprecated Shims for `views/Traces.tsx` until the watch UI replaces it. */
const traceShims = {
  traceStart: () => Promise.resolve(),
  traceFinish: (name: string) => (void name, watchApi.watchFinish()),
  traceCancel: watchApi.watchCancel,
  tracesList: watchApi.watchesList,
  traceDelete: watchApi.watchDelete,
  installPick: watchApi.watchPick,
  installerOpen: (path: string) => (void path, Promise.resolve()),
};
// --- end install watch ---------------------------------------------------

export type PlatformInfo = {
  os: 'windows' | 'macos' | 'linux';
  elevated: boolean;
  restorePointSupported: boolean;
  version: string;
};

/** Path and why it failed. */
export type Failure = [string, string];

// --- Papierkorb (trash) ---

/** Files go to the system trash (`stored` = 'system'); registry entries to UwUSweep's own. */
export type TrashItem = {
  kind: ItemKind;
  original: string;
  value?: string | null;
  /** `files/0`, `registry/3.json` inside the batch folder, or 'system'. */
  stored: string;
  /** macOS: where in the Trash it lies now. */
  trashed?: string | null;
  size?: number | null;
};

export type TrashBatch = {
  id: string;
  appName: string;
  /** Seconds since the epoch. */
  created: number;
  items: TrashItem[];
  needsAdmin: boolean;
};

export type SweepReport = { batches: TrashBatch[]; failed: Failure[] };

export const trashApi = {
  trashPut: (appName: string, items: Leftover[]) =>
    invoke<SweepReport>('trash_put', { appName, items }),
  trashList: () => invoke<TrashBatch[]>('trash_list'),
  trashRestore: (id: string) => invoke<Failure[]>('trash_restore', { id }),
  trashPurge: (id: string) => invoke<void>('trash_purge', { id }),
  trashCleanup: (days: number) => invoke<number>('trash_cleanup', { days }),
  trashReveal: (id: string) => invoke<void>('trash_reveal', { id }),
};

// --- end Papierkorb ---

export const api = {
  ...trashApi,
  platformInfo: () => invoke<PlatformInfo>('platform_info'),
  appsList: () => invoke<App[]>('apps_list'),
  leftoversScan: (appId: string, level: ScanLevel) =>
    invoke<Leftover[]>('leftovers_scan', { appId, level }),
  uninstallStart: (appId: string, quiet: boolean, restorePoint: boolean) =>
    invoke<{ restorePointError?: string | null }>('uninstall_start', {
      appId,
      quiet,
      restorePoint,
    }),
  autostartList: () => invoke<AutostartEntry[]>('autostart_list'),
  autostartSet: (entry: AutostartEntry, enabled: boolean) =>
    invoke<void>('autostart_set', { entry, enabled }),
  ...watchApi,
  ...traceShims,
  revealPath: (path: string) => invoke<void>('reveal_path', { path }),
  openLink: (url: string) => invoke<void>('open_link', { url }),
  logDetail: (on: boolean) => invoke<void>('log_detail', { on }),
  openLogFolder: () => invoke<void>('open_log_folder'),
};

// ------------------------------------------------------------ program icons

/**
 * Real program icons as `data:` URLs (PNG or SVG), or `null` when a program
 * has none: then show the neutral app symbol from the design package's
 * `ICONS`, never a blob avatar. Rust keeps converted icons on disk; these
 * also remember each answer for the session, so rows can ask freely.
 */
const iconRequests = new Map<string, Promise<string | null>>();

function remembered(key: string, load: () => Promise<string | null>) {
  let request = iconRequests.get(key);
  if (!request) {
    request = load().catch(() => null);
    iconRequests.set(key, request);
  }
  return request;
}

export const iconsApi = {
  /** The icon of an app from the last `appsList()`, by its id. */
  appIcon: (id: string) => remembered(`app:${id}`, () => invoke<string | null>('app_icon', { id })),
  /** The icon of the program an autostart entry starts. */
  programIcon: ({ command, location }: Pick<AutostartEntry, 'command' | 'location'>) =>
    remembered(`program:${command}\n${location}`, () =>
      invoke<string | null>('program_icon', { command, location }),
    ),
  /** Forget remembered answers, e.g. after a new app list. */
  clear: () => iconRequests.clear(),
};

export const isCancelled = (error: unknown) => String(error) === 'cancelled';

/** An error from Rust as one line. */
export const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/** 1.4 GB, 320 KB … in the app's language. */
export function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  const digits = unit === 0 || value >= 100 ? 0 : 1;
  return `${value.toLocaleString(locale(), { maximumFractionDigits: digits })} ${units[unit]}`;
}

/** A day as the app's language writes it; accepts YYYY-MM-DD or epoch seconds. */
export function formatDate(value: string | number | null | undefined): string {
  if (value == null || value === '') return '';
  const date =
    typeof value === 'number' ? new Date(value * 1000) : new Date(`${value.slice(0, 10)}T12:00`);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' });
}

export const sum = (values: (number | null | undefined)[]) =>
  values.reduce<number>((total, value) => total + (value ?? 0), 0);

export const isRegistry = (kind: ItemKind) => kind === 'regKey' || kind === 'regValue';

/** Whether the unattended uninstall can be offered for this app. */
export const canQuiet = (app: App) => Boolean(app.quietUninstall || app.wingetId);
