/** Every installed program on the left; the chosen one, and uninstalling it, on the right. */

import {
  EmptyState,
  Hint,
  Icon,
  IconButton,
  ICONS,
  NyuScene,
  Segmented,
  TextInput,
} from '@uwusuite/design';
import type { RefObject } from 'react';
import { useCallback, useMemo, useRef, useState } from 'react';
import {
  formatBytes,
  formatDate,
  iconsApi,
  type App,
  type PlatformInfo,
  type SourceKind,
} from '../lib/api';
import { N_, t, useLanguage } from '../lib/i18n';
import { ListHeader, Loading, ProgramIcon, Row, SplitView } from './common';
import { ProgramDetail } from './ProgramDetail';

type Sort = 'name' | 'size' | 'date';
type Filter = 'all' | 'desktop' | 'store' | 'package' | 'flatpak' | 'snap';

const FILTER_SOURCES: Record<Exclude<Filter, 'all'>, SourceKind[]> = {
  desktop: ['registry', 'macApp'],
  store: ['store'],
  package: ['package'],
  flatpak: ['flatpak'],
  snap: ['snap'],
};

const FILTER_LABELS: Record<Filter, string> = {
  all: N_('Alle'),
  desktop: N_('Desktop-Apps'),
  store: N_('Store'),
  package: N_('Pakete'),
  flatpak: 'Flatpak',
  snap: 'Snap',
};

/** Which filters make sense where: macOS has only app bundles. */
function filtersFor(os: PlatformInfo['os'] | undefined): Filter[] {
  if (os === 'windows') return ['all', 'desktop', 'store'];
  if (os === 'linux') return ['all', 'package', 'flatpak', 'snap'];
  return [];
}

export function Programs({
  apps,
  error,
  info,
  search,
  onSearch,
  searchRef,
  onReload,
  selectedId,
  onSelect,
}: {
  apps: App[] | null;
  error: string | null;
  info: PlatformInfo | null;
  search: string;
  onSearch: (value: string) => void;
  searchRef: RefObject<HTMLInputElement>;
  onReload: () => void;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}) {
  const lang = useLanguage();
  const [sort, setSort] = useState<Sort>('name');
  const [filter, setFilter] = useState<Filter>('all');
  // While a program is being uninstalled, the list stays on it.
  const [busy, setBusy] = useState(false);
  const filters = filtersFor(info?.os);

  const shown = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    const list = (apps ?? []).filter((app) => {
      if (filter !== 'all' && !FILTER_SOURCES[filter].includes(app.source.kind)) return false;
      const hay = `${app.name} ${app.publisher ?? ''}`.toLowerCase();
      return words.every((word) => hay.includes(word));
    });
    const byName = (a: App, b: App) => a.name.localeCompare(b.name, lang);
    list.sort((a, b) => {
      if (sort === 'size') return (b.size ?? 0) - (a.size ?? 0) || byName(a, b);
      if (sort === 'date') return (b.installedOn ?? '').localeCompare(a.installedOn ?? '');
      return byName(a, b);
    });
    return list;
  }, [apps, search, filter, sort, lang]);

  // An uninstalled program leaves the list before its leftovers are swept; the detail keeps it.
  const held = useRef<App | undefined>(undefined);
  const found = selectedId ? apps?.find((app) => app.id === selectedId) : undefined;
  if (found) held.current = found;
  const selected = found ?? (busy && held.current?.id === selectedId ? held.current : undefined);
  const iconOf = useCallback((id: string) => () => iconsApi.appIcon(id), []);

  const list = (
    <section aria-labelledby="programs-title" className="flex h-full min-h-0 flex-col">
      <ListHeader
        id="programs-title"
        title={t('Programme')}
        count={apps?.length}
        actions={
          <IconButton icon={ICONS.refresh} label={t('Neu laden')} size="sm" onClick={onReload} />
        }
      >
        <label className="relative">
          <span className="sr-only">{t('Programme durchsuchen')}</span>
          <Icon
            icon={ICONS.search}
            size="sm"
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted"
          />
          <TextInput
            ref={searchRef}
            type="search"
            value={search}
            onChange={(event) => onSearch(event.target.value)}
            placeholder={t('Suchen …')}
            className="pl-9"
          />
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <Segmented
            label={t('Sortieren nach')}
            value={sort}
            onChange={setSort}
            options={[
              { value: 'name', label: t('Name') },
              { value: 'size', label: t('Größe') },
              { value: 'date', label: t('Datum') },
            ]}
          />
          {filters.length > 1 && (
            <Segmented
              label={t('Herkunft')}
              value={filters.includes(filter) ? filter : 'all'}
              onChange={setFilter}
              options={filters.map((value) => ({ value, label: t(FILTER_LABELS[value]) }))}
            />
          )}
        </div>
      </ListHeader>
      {error && (
        <Hint tone="danger" className="mx-4 mb-3">
          {t('Die Programmliste ging nicht: {error}', { error })}
        </Hint>
      )}
      <div className="min-h-0 flex-1 overflow-auto px-2 pb-3">
        {apps === null ? (
          <Loading>{t('Ich schaue nach, was installiert ist …')}</Loading>
        ) : shown.length === 0 ? (
          <EmptyState
            compact
            art={<NyuScene name={search ? 'noResults' : 'empty'} />}
            title={search ? t('Nichts gefunden') : t('Keine Programme')}
            body={
              search
                ? t('Zu „{query}“ passt kein Programm.', { query: search })
                : t('Hier ist es gerade ganz leer.')
            }
          />
        ) : (
          <ul className="flex flex-col gap-0.5" aria-label={t('Programme')}>
            {shown.map((app) => (
              <li key={app.id}>
                <Row
                  selected={app.id === selectedId}
                  disabled={busy && app.id !== selectedId}
                  onSelect={() => onSelect(app.id)}
                >
                  <ProgramIcon load={iconOf(app.id)} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{app.name}</span>
                    <span className="block truncate text-meta text-muted">
                      {app.publisher || t('Unbekannter Hersteller')}
                    </span>
                  </span>
                  <span className="flex shrink-0 flex-col items-end text-meta text-muted tabular-nums">
                    <span>{formatBytes(app.size) || '–'}</span>
                    <span className="text-caption">{formatDate(app.installedOn)}</span>
                  </span>
                </Row>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );

  return (
    <SplitView
      open={Boolean(selected)}
      list={list}
      detail={
        selected ? (
          <ProgramDetail
            key={selected.id}
            app={selected}
            info={info}
            onBack={() => onSelect(null)}
            onBusy={setBusy}
            onChanged={onReload}
          />
        ) : (
          <EmptyState
            className="h-full"
            art={<NyuScene name="pick" />}
            title={t('Such dir ein Programm aus')}
            body={t(
              'Links siehst du alles, was installiert ist. Wähl eins, dann zeige ich dir, was es mitbringt und wie es wieder verschwindet.',
            )}
          />
        )
      }
    />
  );
}
