// Kept apart from api.ts (no Tauri imports), so `tests/` can run it with plain Node.

import type { AutostartEntry, Leftover } from './api';

/**
 * An autostart entry as something the Papierkorb takes: a Run value as a
 * registry value, a shortcut, `.desktop`, unit or plist file as a file (into
 * the system trash). `null` for what can only be switched off: services,
 * scheduled tasks and files the system owns (another user's or a package's).
 */
export function autostartLeftover(entry: AutostartEntry): Leftover | null {
  const base = {
    size: null,
    confidence: 'high' as const,
    reason: 'autostart',
    needsAdmin: entry.needsAdmin,
  };
  switch (entry.place) {
    case 'runUser':
    case 'runMachine':
      // The id is `run:HKCU:<value>`, `run32:HKLM:<value>` …; the shown name may be the program's.
      return {
        ...base,
        kind: 'regValue',
        path: entry.location,
        value: entry.id.replace(/^[^:]*:[^:]*:/, ''),
      };
    case 'service':
    case 'scheduledTask':
      return null;
    default:
      // Package files (/usr, /etc): switching off writes an override; removing them is the package's job.
      return /^\/(usr|etc|lib)\//.test(entry.location)
        ? null
        : { ...base, kind: 'file', path: entry.location };
  }
}
