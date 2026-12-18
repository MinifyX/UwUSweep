/**
 * Installation beobachten: a setup opened through UwUSweep (drop, "Setup
 * auswählen", Open with, Explorer's context menu) is watched by itself.
 * What it adds is written down, so the leftover search finds it later even
 * when the names give nothing away. Rust runs the watch; this shows it.
 */

import {
  Button,
  Card,
  Dialog,
  EmptyState,
  Hint,
  Icon,
  ICONS,
  Nyu,
  NyuBusy,
  NyuScene,
  Tag,
} from '@uwusuite/design';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { useCallback, useEffect, useState } from 'react';
import {
  api,
  errorText,
  formatBytes,
  formatDate,
  isCancelled,
  isRegistry,
  sum,
  type InstallWatch,
  type PlatformInfo,
  type WatchStatus,
} from '../lib/api';
import { t } from '../lib/i18n';
import { toasts } from '../lib/toasts';
import { BackButton, ListHeader, Loading, Row, SplitView } from './common';

const NOW = 'now';

export function Watch({ status, info }: { status: WatchStatus; info: PlatformInfo | null }) {
  const [watches, setWatches] = useState<InstallWatch[] | null>(null);
  const [selectedId, setSelectedId] = useState<string>(NOW);
  const [deleting, setDeleting] = useState<InstallWatch | null>(null);

  const load = useCallback(() => {
    api
      .watchesList()
      .then(setWatches)
      .catch((err) => {
        setWatches((old) => old ?? []);
        toasts.show(t('Das ging nicht.'), { tone: 'error', detail: errorText(err) });
      });
  }, []);
  useEffect(load, [load]);
  // A finished watch joins the list.
  useEffect(() => {
    if (status.phase === 'done') load();
  }, [status, load]);

  const remove = async (watch: InstallWatch) => {
    setDeleting(null);
    try {
      await api.watchDelete(watch.id);
      setSelectedId(NOW);
      load();
    } catch (err) {
      toasts.show(t('Das ging nicht.'), { tone: 'error', detail: errorText(err) });
    }
  };

  const active = status.phase !== 'idle' && status.phase !== 'done' && status.phase !== 'failed';
  const selected = watches?.find((watch) => watch.id === selectedId);

  const list = (
    <section aria-labelledby="watch-title" className="flex h-full min-h-0 flex-col">
      <ListHeader id="watch-title" title={t('Installation beobachten')} />
      <div className="min-h-0 flex-1 overflow-auto px-2 pb-3">
        <Row selected={selectedId === NOW} onSelect={() => setSelectedId(NOW)}>
          <span
            className="sweep-icon grid size-8 shrink-0 place-items-center"
            data-fallback=""
            aria-hidden
          >
            <Icon icon={active ? ICONS.pending : ICONS.add} size="md" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate font-semibold">
              {active ? t('Läuft gerade') : t('Neue Installation')}
            </span>
            <span className="block truncate text-meta text-muted">
              {active && 'setup' in status ? status.setup : t('Setup hineinziehen oder auswählen')}
            </span>
          </span>
        </Row>
        <h2 className="sweep-group-title mt-3">{t('Bisher beobachtet')}</h2>
        {watches === null ? (
          <Loading>{t('Einen Moment …')}</Loading>
        ) : watches.length === 0 ? (
          <p className="px-3 py-2 text-meta text-muted">{t('Noch keine.')}</p>
        ) : (
          <ul className="flex flex-col gap-0.5" aria-label={t('Bisher beobachtet')}>
            {watches.map((watch) => (
              <li key={watch.id}>
                <Row selected={watch.id === selectedId} onSelect={() => setSelectedId(watch.id)}>
                  <span
                    className="sweep-icon grid size-8 shrink-0 place-items-center"
                    data-fallback=""
                    aria-hidden
                  >
                    <Icon icon={ICONS.history} size="md" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{watch.name}</span>
                    <span className="block truncate text-meta text-muted">
                      {[
                        formatDate(watch.created),
                        t('{count} Sachen', { count: watch.items.length }),
                      ].join(' · ')}
                    </span>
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
    <>
      <SplitView
        open={selectedId !== NOW}
        list={list}
        detail={
          selected ? (
            <Recording
              watch={selected}
              onBack={() => setSelectedId(NOW)}
              onDelete={() => setDeleting(selected)}
            />
          ) : (
            <Now status={status} info={info} onShow={setSelectedId} />
          )
        }
      />
      <Dialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        width="sm"
        padded
        tone="warning"
        title={t('Beobachtung löschen?')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeleting(null)}>
              {t('Behalten')}
            </Button>
            <Button variant="danger" onClick={() => deleting && remove(deleting)}>
              {t('Löschen')}
            </Button>
          </>
        }
      >
        <p>
          {t(
            'Die Reste-Suche für {name} muss dann wieder raten. Das Programm selbst bleibt, wie es ist.',
            { name: deleting?.name ?? '' },
          )}
        </p>
      </Dialog>
    </>
  );
}

/** The current watch, or the invitation to start one. */
function Now({
  status,
  info,
  onShow,
}: {
  status: WatchStatus;
  info: PlatformInfo | null;
  onShow: (id: string) => void;
}) {
  const [hover, setHover] = useState(false);

  // Rust takes the drop itself; the page only lights the zone up.
  useEffect(() => {
    let stop: (() => void) | undefined;
    let live = true;
    getCurrentWebview()
      .onDragDropEvent(({ payload }) =>
        setHover(payload.type === 'enter' || payload.type === 'over'),
      )
      .then((unlisten) => (live ? (stop = unlisten) : unlisten()))
      .catch(() => undefined);
    return () => {
      live = false;
      stop?.();
    };
  }, []);

  const fail = (err: unknown) => {
    if (!isCancelled(err))
      toasts.show(t('Das ging nicht.'), { tone: 'error', detail: errorText(err) });
  };
  const pick = () => api.watchPick().catch(fail);
  const reset = () => api.watchCancel().catch(fail);

  if (status.phase === 'preparing' || status.phase === 'running' || status.phase === 'finishing') {
    const text =
      status.phase === 'preparing'
        ? t('Ich merke mir, wie es vorher aussieht …')
        : status.phase === 'finishing'
          ? t('Das Setup ist fertig. Ich schaue, was dazugekommen ist …')
          : status.auto
            ? t(
                'Das Setup läuft. Klick dich ganz normal durch, ich schaue zu und höre von selbst auf.',
              )
            : t('Das Setup läuft. Wenn die Installation fertig ist, sag mir Bescheid.');
    return (
      <article
        aria-labelledby="watch-now-title"
        className="mx-auto flex w-full max-w-[46rem] flex-col gap-4 px-6 py-5"
      >
        <Card>
          <div className="flex flex-col items-center gap-4 py-6 text-center">
            <h2 id="watch-now-title" className="text-section font-bold break-all">
              {status.setup}
            </h2>
            <NyuBusy label={text} size={140} className="max-w-[30rem] text-muted" />
            <div className="flex flex-wrap justify-center gap-2">
              {status.phase === 'running' && !status.auto && (
                <Button
                  variant="primary"
                  icon={ICONS.done}
                  onClick={() => api.watchFinish().catch(fail)}
                >
                  {t('Installation ist fertig')}
                </Button>
              )}
              <Button variant="secondary" onClick={reset}>
                {t('Nicht mehr beobachten')}
              </Button>
            </div>
            <p className="text-caption text-muted">
              {t('Das beendet nur das Beobachten. Das Setup läuft weiter.')}
            </p>
          </div>
        </Card>
      </article>
    );
  }

  if (status.phase === 'done') {
    return (
      <article className="mx-auto flex w-full max-w-[46rem] flex-col gap-4 px-6 py-5">
        <EmptyState
          art={<NyuScene name="done" />}
          title={t('{name} ist installiert', { name: status.watch.name })}
          body={t(
            'Ich habe {count} Sachen mitgeschrieben. Wenn du es später deinstallierst, finde ich sie alle wieder.',
            { count: status.watch.items.length },
          )}
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Button variant="primary" onClick={() => onShow(status.watch.id)}>
                {t('Ansehen')}
              </Button>
              <Button variant="secondary" onClick={reset}>
                {t('Nächstes Setup')}
              </Button>
            </div>
          }
        />
      </article>
    );
  }

  return (
    <article
      aria-labelledby="watch-idle-title"
      className="mx-auto flex w-full max-w-[46rem] flex-col gap-5 px-6 py-6"
    >
      {status.phase === 'failed' && (
        <Hint tone={status.error === 'cancelled' ? 'info' : 'danger'}>
          {status.error === 'cancelled'
            ? t('Abgebrochen. {setup} wurde nicht gestartet.', { setup: status.setup })
            : t('{setup} ließ sich nicht beobachten: {error}', {
                setup: status.setup,
                error: status.error,
              })}
        </Hint>
      )}
      <div className="sweep-drop" data-hover={hover ? '' : undefined}>
        <Nyu pose="lupe" size={120} />
        <h2 id="watch-idle-title" className="text-section font-bold">
          {t('Setup hier hineinziehen')}
        </h2>
        <p className="max-w-[30rem] text-muted">
          {t(
            'Ich starte es und schreibe mit, was es auf deinen Computer legt. Sobald das Setup fertig ist, höre ich von selbst auf.',
          )}
        </p>
        <Button variant="primary" icon={ICONS.folderOpen} onClick={pick}>
          {t('Setup auswählen …')}
        </Button>
      </div>
      <Card title={t('So geht es auch')} icon={ICONS.tip}>
        <ul className="flex list-disc flex-col gap-1.5 pl-5 text-muted">
          {info?.os === 'windows' && (
            <li>{t('Rechtsklick auf eine .exe oder .msi → „Mit UwUSweep installieren“.')}</li>
          )}
          <li>{t('„Öffnen mit“ → UwUSweep, oder das Setup auf das UwUSweep-Symbol ziehen.')}</li>
          <li>{t('Später findet die Reste-Suche alles wieder, was ich hier mitschreibe.')}</li>
        </ul>
      </Card>
    </article>
  );
}

function Recording({
  watch,
  onBack,
  onDelete,
}: {
  watch: InstallWatch;
  onBack: () => void;
  onDelete: () => void;
}) {
  const files = watch.items.filter((item) => !isRegistry(item.kind));
  const registry = watch.items.filter((item) => isRegistry(item.kind));
  return (
    <article
      aria-labelledby="recording-title"
      className="mx-auto flex w-full max-w-[46rem] flex-col gap-4 px-6 py-5"
    >
      <BackButton onClick={onBack}>{t('Installation beobachten')}</BackButton>
      <header className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 id="recording-title" className="text-title font-bold break-words">
            {watch.name}
          </h2>
          <p className="text-meta text-muted">
            {[
              t('Beobachtet am {date}', { date: formatDate(watch.created) }),
              formatBytes(sum(files.map((item) => item.size))),
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
        <Button variant="danger" size="sm" icon={ICONS.delete} onClick={onDelete}>
          {t('Löschen')}
        </Button>
      </header>
      <Hint>
        {t('Deinstallierst du {name}, nimmt die Reste-Suche diese Liste dazu.', {
          name: watch.name,
        })}
      </Hint>
      {[
        { title: t('Dateien und Ordner'), items: files },
        { title: t('Registry'), items: registry },
      ]
        .filter((group) => group.items.length > 0)
        .map((group) => (
          <Card
            key={group.title}
            title={group.title}
            subtitle={t('{count} Sachen', { count: group.items.length })}
          >
            <ul className="flex flex-col gap-2">
              {group.items.map((item, index) => (
                <li key={index} className="flex flex-wrap items-baseline gap-x-2">
                  <span className="uwu-mono selectable min-w-0 text-meta break-all">
                    {item.path}
                    {item.value ? ` → ${item.value}` : ''}
                  </span>
                  {item.size != null && (
                    <span className="text-caption text-muted">{formatBytes(item.size)}</span>
                  )}
                  {item.needsAdmin && <Tag tone="warning">{t('Admin')}</Tag>}
                </li>
              ))}
            </ul>
          </Card>
        ))}
    </article>
  );
}
