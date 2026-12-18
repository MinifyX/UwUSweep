// What removing an autostart entry hands to the Papierkorb.
//   node --experimental-strip-types --test tests/
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AutostartEntry } from '../src/lib/api.ts';
import { autostartLeftover } from '../src/lib/autostart.ts';

const entry = (patch: Partial<AutostartEntry>): AutostartEntry => ({
  id: 'x',
  name: 'Some App',
  command: 'app.exe',
  place: 'runUser',
  location: '',
  enabled: true,
  needsAdmin: false,
  exe: null,
  impact: 'low',
  ...patch,
});

test('a Run value becomes that registry value, named by the id, not the shown name', () => {
  const run = 'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Run';
  const item = autostartLeftover(
    entry({
      id: 'run32:HKLM:Helper: v2',
      name: 'Pretty Name',
      place: 'runMachine',
      location: run,
      needsAdmin: true,
    }),
  );
  assert.deepEqual(
    { kind: item?.kind, path: item?.path, value: item?.value, admin: item?.needsAdmin },
    { kind: 'regValue', path: run, value: 'Helper: v2', admin: true },
  );
});

test('files go as files; services, tasks and package files only switch off', () => {
  const user = '/home/nyu/.config/autostart/app.desktop';
  assert.equal(autostartLeftover(entry({ place: 'xdg', location: user }))?.path, user);
  assert.equal(
    autostartLeftover(entry({ place: 'xdg', location: '/etc/xdg/autostart/app.desktop' })),
    null,
  );
  assert.equal(
    autostartLeftover(entry({ place: 'systemdUser', location: '/usr/lib/systemd/user/a.service' })),
    null,
  );
  assert.equal(autostartLeftover(entry({ place: 'service', location: 'HKLM\\SYSTEM\\x' })), null);
  assert.equal(autostartLeftover(entry({ place: 'scheduledTask', location: '\\Task' })), null);
});
