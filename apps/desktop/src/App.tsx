/**
 * The window: title bar, the sidebar with the four views, and what floats
 * above them (settings, the command palette, toasts). Each view is a list on
 * the left and the chosen thing on the right.
 *
 * The app list lives here because two places need it: the Programme view and
 * the command palette's search. The install watch's state lives here too, so
 * a setup opened from outside brings its view up wherever the window was.
 */

import {
  CommandPalette,
  detectPlatform,
  Icon,
  ICONS,
  matchesAccelerator,
  NavIndicator,
  revealFrom,
  StatusDot,
  TitleBar,
  TitleBarAction,
  Toaster,
  UwuLabels,
  useTypeScale,
  withShortcut,
  Wordmark,
  cx,
  type CommandGroup,
} from '@uwusuite/design';
import { nyuSvg } from '@uwusuite/design/nyu-svg';
import { setMacMenu, useTauriWindow } from '@uwusuite/design/tauri';
import type { LucideIcon } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  api,
  errorText,
  iconsApi,
  type App as AppInfo,
  type PlatformInfo,
  type WatchStatus,
} from './lib/api';
import { N_, t, useLanguage } from './lib/i18n';
import { getSettings, useSettings } from './lib/settings';
import { toasts } from './lib/toasts';
import { Autostart } from './views/Autostart';
import { Programs } from './views/Programs';
import { SettingsDialog } from './views/SettingsDialog';
import { Trash } from './views/Trash';
import { Watch } from './views/Watch';

type View = 'programs' | 'autostart' | 'watch' | 'trash';

const VIEWS: { id: View; label: string; icon: LucideIcon }[] = [
  { id: 'programs', label: N_('Programme'), icon: ICONS.app },
  { id: 'autostart', label: N_('Autostart'), icon: ICONS.start },
  { id: 'watch', label: N_('Installation beobachten'), icon: ICONS.show },
  { id: 'trash', label: N_('Papierkorb'), icon: ICONS.delete },
];

const SHORTCUTS = { palette: 'CmdOrCtrl+K', search: 'CmdOrCtrl+F', settings: 'CmdOrCtrl+,' };

/** UwUSweep's symbol: Nyu in her box, as on the app icon. A fixed string from the package. */
function Logo() {
  return (
    <span
      aria-hidden
      className="inline-flex h-[1.3em] [&>svg]:h-full [&>svg]:w-auto"
      dangerouslySetInnerHTML={{ __html: nyuSvg({ shell: 'box', label: '' }) }}
    />
  );
}

export function App() {
  const lang = useLanguage();
  const settings = useSettings();
  useTypeScale({ font: 'uwu', textSize: settings.textSize });
  const controls = useTauriWindow();
  const os = useMemo(() => detectPlatform(), []);

  const [info, setInfo] = useState<PlatformInfo | null>(null);
  const [view, setView] = useState<View>('programs');
  const [apps, setApps] = useState<AppInfo[] | null>(null);
  const [appsError, setAppsError] = useState<string | null>(null);
  const [selectedApp, setSelectedApp] = useState<string | null>(null);
  const [watch, setWatch] = useState<WatchStatus>({ phase: 'idle' });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState('');
  const [search, setSearch] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);

  // Once per start: the window is uncovered from the wordmark.
  useEffect(() => {
    if (frameRef.current) revealFrom(frameRef.current);
  }, []);

  const loadApps = useCallback(() => {
    setAppsError(null);
    iconsApi.clear();
    api
      .appsList()
      .then(setApps)
      .catch((error) => {
        setApps((old) => old ?? []);
        setAppsError(errorText(error));
      });
  }, []);

  useEffect(() => {
    api.platformInfo().then(setInfo, () => undefined);
    loadApps();
    // Old sweeps leave UwUSweep's own Papierkorb once per start, after the kept days.
    api
      .trashCleanup(Number(getSettings().trashDays))
      .catch((error) => console.warn('trash cleanup', error));
  }, [loadApps]);

  // A setup opened through UwUSweep (drop, Open with, the context menu) is watched at once.
  useEffect(() => {
    let stop: (() => void) | undefined;
    let live = true;
    api.watchStatus().then(
      (status) => live && setWatch(status),
      () => undefined,
    );
    api
      .onInstallWatch((status) => {
        setWatch(status);
        if (status.phase === 'preparing') setView('watch');
        // A new program is installed: the list is out of date.
        if (status.phase === 'done') loadApps();
      })
      .then((unlisten) => (live ? (stop = unlisten) : unlisten()))
      .catch(() => undefined);
    return () => {
      live = false;
      stop?.();
    };
  }, [loadApps]);

  useEffect(() => {
    api.logDetail(settings.detailedLog).catch(() => undefined);
  }, [settings.detailedLog]);

  useEffect(() => {
    setMacMenu({ appName: 'UwUSweep', lang, onSettings: () => setSettingsOpen(true) }, os).catch(
      () => undefined,
    );
  }, [lang, os]);

  const focusSearch = useCallback(() => {
    setView('programs');
    // The list mounts first when another view was open.
    requestAnimationFrame(() => searchRef.current?.focus());
  }, []);

  useEffect(() => {
    const apple = os === 'mac';
    const onKey = (event: KeyboardEvent) => {
      if (matchesAccelerator(event, SHORTCUTS.palette, apple)) {
        event.preventDefault();
        setPaletteQuery('');
        setPaletteOpen(true);
      } else if (matchesAccelerator(event, SHORTCUTS.search, apple)) {
        event.preventDefault();
        focusSearch();
      } else if (matchesAccelerator(event, SHORTCUTS.settings, apple)) {
        event.preventDefault();
        setSettingsOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [os, focusSearch]);

  const watching =
    watch.phase === 'preparing' || watch.phase === 'running' || watch.phase === 'finishing';

  const groups: CommandGroup[] = [
    {
      id: 'views',
      title: t('Ansichten'),
      items: [
        ...VIEWS.map((item) => ({
          id: item.id,
          label: t(item.label),
          text: t(item.label),
          icon: <Icon icon={item.icon} size="sm" />,
          onSelect: () => {
            setView(item.id);
            setPaletteOpen(false);
          },
        })),
        {
          id: 'settings',
          label: t('Einstellungen'),
          text: t('Einstellungen'),
          icon: <Icon icon={ICONS.settings} size="sm" />,
          onSelect: () => {
            setPaletteOpen(false);
            setSettingsOpen(true);
          },
        },
      ],
    },
  ];
  if (paletteQuery.trim() && apps?.length) {
    groups.push({
      id: 'apps',
      title: t('Programme'),
      items: apps.map((app) => ({
        id: `app:${app.id}`,
        label: app.name,
        text: app.name,
        detail: app.publisher ?? undefined,
        keywords: app.publisher ? [app.publisher] : [],
        onSelect: () => {
          setView('programs');
          setSelectedApp(app.id);
          setPaletteOpen(false);
        },
      })),
    });
  }

  const wordmark = <Wordmark product="Sweep" icon={<Logo />} />;

  return (
    <UwuLabels labels={lang}>
      <div ref={frameRef} className="sweep-frame">
        <TitleBar
          platform={os}
          controls={controls}
          brand={<span data-uwu-reveal-origin>{wordmark}</span>}
          actions={
            <>
              <TitleBarAction
                label={withShortcut(t('Suchen'), SHORTCUTS.palette, os, lang)}
                onClick={() => setPaletteOpen(true)}
              >
                <Icon icon={ICONS.search} size="sm" />
              </TitleBarAction>
              <TitleBarAction
                label={withShortcut(t('Einstellungen'), SHORTCUTS.settings, os, lang)}
                onClick={() => setSettingsOpen(true)}
              >
                <Icon icon={ICONS.settings} size="sm" />
              </TitleBarAction>
            </>
          }
        />
        <div className="sweep-body">
          <nav aria-label={t('Ansichten')} className="sweep-nav">
            {os === 'mac' && (
              <div className="px-3 pt-2 pb-4 text-[19px]" data-uwu-reveal-origin>
                {wordmark}
              </div>
            )}
            <ul className="flex flex-col gap-0.5">
              {VIEWS.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    aria-current={view === item.id ? 'page' : undefined}
                    onClick={() => setView(item.id)}
                    className="sweep-nav-item"
                  >
                    <Icon icon={item.icon} size="md" />
                    <span className="sweep-nav-label">{t(item.label)}</span>
                    {item.id === 'programs' && apps && (
                      <span className="sweep-nav-count">{apps.length}</span>
                    )}
                    {item.id === 'watch' && watching && (
                      <span className="sweep-nav-count">
                        <StatusDot state="connecting" />
                        <span className="sr-only">{t('läuft')}</span>
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
            <NavIndicator />
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className={cx('sweep-nav-item', 'mt-auto')}
            >
              <Icon icon={ICONS.settings} size="md" />
              <span className="sweep-nav-label">{t('Einstellungen')}</span>
            </button>
          </nav>
          <main key={view} className="sweep-main uwu-page">
            {view === 'programs' && (
              <Programs
                apps={apps}
                error={appsError}
                info={info}
                search={search}
                onSearch={setSearch}
                searchRef={searchRef}
                onReload={loadApps}
                selectedId={selectedApp}
                onSelect={setSelectedApp}
              />
            )}
            {view === 'autostart' && <Autostart />}
            {view === 'watch' && <Watch status={watch} info={info} />}
            {view === 'trash' && <Trash info={info} />}
          </main>
        </div>
      </div>
      <SettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} info={info} />
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        groups={groups}
        query={paletteQuery}
        onQueryChange={setPaletteQuery}
        placeholder={t('Ansicht oder Programm suchen …')}
      />
      <Toaster store={toasts} />
    </UwuLabels>
  );
}
