/**
 * The Papierkorb: every sweep that can still be undone. Files lie in the
 * system's trash; registry entries, autostart entries and what the 0.1 betas
 * kept in their own folder lie in UwUSweep's, until their days run out.
 */

import {
  Button,
  Card,
  Dialog,
  EmptyState,
  Hint,
  Icon,
  IconButton,
  ICONS,
  NyuScene,
  Tag,
} from '@uwusuite/design';
import { useCallback, useEffect, useState } from 'react';
import {
  api,
  errorText,
  formatBytes,
  formatDate,
  isCancelled,
  isRegistry,
  sum,
  type PlatformInfo,
  type TrashBatch,
  type TrashItem,
} from '../lib/api';
import { t } from '../lib/i18n';
import { useSettings } from '../lib/settings';
import { toasts } from '../lib/toasts';
import { BackButton, ListHeader, Loading, Row, SplitView } from './common';

const DAY = 86_400;

/** Where the system keeps its trash, in the words of each system. */
function systemTrash(os: PlatformInfo['os'] | undefined) {
  if (os === 'windows') return t('Papierkorb von Windows');
  if (os === 'macos') return t('Papierkorb im Dock');
  return t('Papierkorb deines Systems');
}

const inSystem = (item: TrashItem) => item.stored === 'system';

export function Trash({ info }: { info: PlatformInfo | null }) {
  const settings = useSettings();
  const [batches, setBatches] = useState<TrashBatch[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [purging, setPurging] = useState<TrashBatch | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    api
      .trashList()
      .then(setBatches)
      .catch((err) => {
        setBatches((old) => old ?? []);
        setError(errorText(err));
      });
  }, []);
  useEffect(load, [load]);

  const fail = (err: unknown) => {
    if (isCancelled(err)) toasts.show(t('Abgebrochen'));
    else toasts.show(t('Das ging nicht.'), { tone: 'error', detail: errorText(err) });
  };

  const restore = async (batch: TrashBatch) => {
    setBusy(batch.id);
    try {
      const failed = await api.trashRestore(batch.id);
      if (failed.length) {
        toasts.show(t('{count} Sachen konnte ich nicht zurücklegen.', { count: failed.length }), {
          tone: 'error',
          detail: failed.map(([path, why]) => `${path}: ${why}`).join('\n'),
        });
      } else {
        toasts.show(t('{name} ist wieder da.', { name: batch.appName }), { tone: 'success' });
        setSelectedId(null);
      }
      load();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(null);
    }
  };

  const purge = async (batch: TrashBatch) => {
    setPurging(null);
    setBusy(batch.id);
    try {
      await api.trashPurge(batch.id);
      toasts.show(t('Endgültig gelöscht.'), { tone: 'success' });
      setSelectedId(null);
      load();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(null);
    }
  };

  const days = Number(settings.trashDays);
  const daysLeft = (batch: TrashBatch) =>
    Math.max(0, days - Math.floor((Date.now() / 1000 - batch.created) / DAY));
  const selected = batches?.find((batch) => batch.id === selectedId);

  const list = (
    <section aria-labelledby="trash-title" className="flex h-full min-h-0 flex-col">
      <ListHeader
        id="trash-title"
        title={t('Papierkorb')}
        count={batches?.length}
        actions={
          <IconButton icon={ICONS.refresh} label={t('Neu laden')} size="sm" onClick={load} />
        }
      >
        <p className="text-meta text-muted">
          {t(
            'Dateien liegen im {place}. Registry- und Autostart-Einträge hebe ich {days} Tage auf.',
            {
              place: systemTrash(info?.os),
              days,
            },
          )}
        </p>
      </ListHeader>
      {error && (
        <Hint tone="danger" className="mx-4 mb-3">
          {error}
        </Hint>
      )}
      <div className="min-h-0 flex-1 overflow-auto px-2 pb-3">
        {batches === null ? (
          <Loading>{t('Einen Moment …')}</Loading>
        ) : batches.length === 0 ? (
          <EmptyState
            compact
            art={<NyuScene name="happy" />}
            title={t('Der Papierkorb ist leer')}
            body={t('Wenn du Reste wegräumst, kannst du sie hier zurückholen.')}
          />
        ) : (
          <ul className="flex flex-col gap-0.5" aria-label={t('Papierkorb')}>
            {batches.map((batch) => (
              <li key={batch.id}>
                <Row selected={batch.id === selectedId} onSelect={() => setSelectedId(batch.id)}>
                  <span
                    className="sweep-icon grid size-8 shrink-0 place-items-center"
                    data-fallback=""
                    aria-hidden
                  >
                    <Icon icon={ICONS.delete} size="md" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{batch.appName}</span>
                    <span className="block truncate text-meta text-muted">
                      {[
                        formatDate(batch.created),
                        t('{count} Sachen', { count: batch.items.length }),
                      ].join(' · ')}
                    </span>
                  </span>
                  <span className="shrink-0 text-meta text-muted tabular-nums">
                    {formatBytes(sum(batch.items.map((item) => item.size)))}
                  </span>
                </Row>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );

  const detail = selected ? (
    <article
      aria-labelledby="trash-detail-title"
      className="mx-auto flex w-full max-w-[46rem] flex-col gap-4 px-6 py-5"
    >
      <BackButton onClick={() => setSelectedId(null)}>{t('Ganzer Papierkorb')}</BackButton>
      <header>
        <h2 id="trash-detail-title" className="text-title font-bold break-words">
          {selected.appName}
        </h2>
        <p className="text-meta text-muted">
          {[
            t('Weggeräumt am {date}', { date: formatDate(selected.created) }),
            formatBytes(sum(selected.items.map((item) => item.size))),
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      </header>

      <Card>
        <div className="flex flex-col gap-3">
          <p>{t('Holt alles genau dorthin zurück, wo es vorher war.')}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              icon={ICONS.restore}
              busy={busy === selected.id}
              disabled={busy !== null}
              onClick={() => restore(selected)}
            >
              {t('Wiederherstellen')}
            </Button>
            {selected.items.some((item) => !inSystem(item)) && (
              <Button
                variant="secondary"
                icon={ICONS.folderOpen}
                onClick={() => api.trashReveal(selected.id).catch(fail)}
              >
                {t('Ordner zeigen')}
              </Button>
            )}
            <Button
              variant="danger"
              icon={ICONS.delete}
              disabled={busy !== null}
              onClick={() => setPurging(selected)}
              className="ml-auto"
            >
              {t('Endgültig löschen')}
            </Button>
          </div>
          {selected.items.some((item) => !inSystem(item)) && (
            <p className="text-meta text-muted">
              {t('Was bei mir liegt, lösche ich in {count} Tagen von selbst.', {
                count: daysLeft(selected),
              })}
            </p>
          )}
        </div>
      </Card>

      <Card title={t('Inhalt')}>
        <ul className="flex flex-col gap-2">
          {selected.items.map((item, index) => (
            <li key={index} className="grid grid-cols-[auto_minmax(0,1fr)] gap-3">
              <Icon
                icon={
                  isRegistry(item.kind)
                    ? ICONS.settings
                    : item.kind === 'dir'
                      ? ICONS.folder
                      : ICONS.file
                }
                size="sm"
                className="mt-0.5 text-muted"
              />
              <span className="min-w-0">
                <span className="uwu-mono selectable block text-meta break-all">
                  {item.original}
                  {item.value ? ` → ${item.value}` : ''}
                </span>
                <span className="mt-1 flex flex-wrap items-center gap-1.5 text-caption text-muted">
                  <Tag tone={inSystem(item) ? 'neutral' : 'pink'}>
                    {inSystem(item) ? systemTrash(info?.os) : t('Bei UwUSweep')}
                  </Tag>
                  {item.size != null && <span>{formatBytes(item.size)}</span>}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </Card>
    </article>
  ) : (
    <EmptyState
      className="h-full"
      art={<NyuScene name="files" />}
      title={t('Nichts ist für immer weg')}
      body={t('Alles, was ich wegräume, kannst du hier zurückholen. Wähl links einen Eintrag aus.')}
    />
  );

  return (
    <>
      <SplitView open={Boolean(selected)} list={list} detail={detail} />
      <Dialog
        open={purging !== null}
        onClose={() => setPurging(null)}
        width="sm"
        padded
        tone="warning"
        title={t('Endgültig löschen?')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setPurging(null)}>
              {t('Behalten')}
            </Button>
            <Button variant="danger" onClick={() => purging && purge(purging)}>
              {t('Endgültig löschen')}
            </Button>
          </>
        }
      >
        <p>
          {t(
            'Was ich von {name} aufhebe, ist dann für immer weg. Dateien im {place} bleiben dort, bis du ihn leerst.',
            { name: purging?.appName ?? '', place: systemTrash(info?.os) },
          )}
        </p>
      </Dialog>
    </>
  );
}
