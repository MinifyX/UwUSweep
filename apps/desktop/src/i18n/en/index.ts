/**
 * The English catalogue: German string → English string, one file per area of
 * the app. See `lib/i18n.ts`.
 */

import app from './app.json';
import autostart from './autostart.json';
import programs from './programs.json';
import trash from './trash.json';
import settings from './settings.json';
import watch from './watch.json';
import wizard from './wizard.json';

export const EN: Readonly<Record<string, string>> = {
  ...app,
  ...autostart,
  ...programs,
  ...trash,
  ...settings,
  ...watch,
  ...wizard,
};
