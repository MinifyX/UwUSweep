/**
 * What starts with the computer: apps, services and scheduled tasks, each
 * with a switch. Slow ones come first. Removing (into the Papierkorb) is only
 * in the detail, so a click in the list never loses anything.
 */

import {
  Button,
  Card,
  Dialog,
  EmptyState,
  Hint,
  IconButton,
  ICONS,
  NyuScene,
  StatusPill,
  Switch,
  Tag,
  type TagTone,
} from '@uwusuite/design';
import { useCallback, useEffect, useState } from 'react';
import {
  api,
  errorText,
  iconsApi,
  isCancelled,
  type AutostartEntry,
  type AutostartImpact,
  type AutostartPlace,
} from '../lib/api';
import { autostartLeftover } from '../lib/autostart';
import { N_, t, useLanguage } from '../lib/i18n';
import { toasts } from '../lib/toasts';
import {
  BackButton,
  Facts,
  FailedList,
  ListHeader,
  Loading,
  ProgramIcon,
  Row,
  SplitView,
} from './common';

type Kind = 'apps' | 'services' | 'tasks';

const KIND_OF: Record<AutostartPlace, Kind> = {
  runUser: 'apps',
  runMachine: 'apps',
  startupUser: 'apps',
  startupCommon: 'apps',
  launchAgentUser: 'apps',
  launchAgentSystem: 'apps',
  xdg: 'apps',
  launchDaemon: 'services',
  systemdUser: 'services',
  service: 'services',
  scheduledTask: 'tasks',
};

const KINDS: { id: Kind; label: string }[] = [
  { id: 'apps', label: N_('Apps') },
  { id: 'services', label: N_('Dienste') },
  { id: 'tasks', label: N_('Geplante Aufgaben') },
];

const PLACES: Record<AutostartPlace, string> = {
  runUser: N_('Registry: nur für dich'),
  runMachine: N_('Registry: für alle'),
  startupUser: N_('Autostart-Ordner: nur für dich'),
  startupCommon: N_('Autostart-Ordner: für alle'),
  launchAgentUser: N_('Launch Agents: nur für dich'),
  launchAgentSystem: N_('Launch Agents: für alle'),
  launchDaemon: N_('Launch Daemons'),
  xdg: N_('Autostart der Arbeitsumgebung'),
  systemdUser: N_('systemd (Benutzer)'),
  service: N_('Dienste'),
  scheduledTask: N_('Geplante Aufgaben'),
};

const IMPACT: Record<AutostartImpact, { label: string; tone: TagTone; text: string }> = {
  high: {
    label: N_('Bremst stark'),
    tone: 'warning',
    text: N_('Startet groß und früh. Ausschalten macht den Start spürbar schneller.'),
  },
  medium: {
    label: N_('Bremst etwas'),
    tone: 'neutral',
    text: N_('Kostet beim Start ein wenig Zeit.'),
  },
  low: {
    label: N_('Bremst kaum'),
    tone: 'success',
    text: N_('Fällt beim Start kaum ins Gewicht.'),
  },
};

const ORDER: Record<AutostartImpact, number> = { high: 0, medium: 1, low: 2 };

export function Autostart() {
  const lang = useLanguage();
  const [entries, setEntries] = useState<AutostartEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    api
      .autostartList()
      .then(setEntries)
      .catch((err) => {
        setEntries((old) => old ?? []);
        setError(errorText(err));
      });
  }, []);
  useEffect(load, [load]);

  const set = async (entry: AutostartEntry, enabled: boolean) => {
    setPending(entry.id);
    try {
      await api.autostartSet(entry, enabled);
      setEntries((old) => old?.map((e) => (e.id === entry.id ? { ...e, enabled } : e)) ?? old);
      toasts.show(
        enabled
          ? t('{name} startet wieder mit.', { name: entry.name })
          : t('{name} startet nicht mehr mit.', { name: entry.name }),
        { tone: 'success' },
      );
    } catch (err) {
      if (isCancelled(err)) toasts.show(t('Abgebrochen'));
      else toasts.show(t('Das ging nicht.'), { tone: 'error', detail: errorText(err) });
    } finally {
      setPending(null);
    }
  };

  const iconOf = useCallback((entry: AutostartEntry) => () => iconsApi.programIcon(entry), []);

  const byKind = (kind: Kind) =>
    (entries ?? [])
      .filter((entry) => KIND_OF[entry.place] === kind)
      .sort(
        (a, b) =>
          Number(b.enabled) - Number(a.enabled) ||
          ORDER[a.impact] - ORDER[b.impact] ||
          a.name.localeCompare(b.name, lang),
      );
  const selected = entries?.find((entry) => entry.id === selectedId);
  const slow = (entries ?? []).filter((entry) => entry.enabled && entry.impact === 'high').length;

  const list = (
    <section aria-labelledby="autostart-title" className="flex h-full min-h-0 flex-col">
      <ListHeader
        id="autostart-title"
        title={t('Autostart')}
        count={entries?.length}
        actions={
          <IconButton icon={ICONS.refresh} label={t('Neu laden')} size="sm" onClick={load} />
        }
      >
        <p className="text-meta text-muted">
          {slow > 0
            ? t('{count} davon bremsen den Start stark.', { count: slow })
            : t('Was beim Anmelden von selbst startet.')}
        </p>
      </ListHeader>
      {error && (
        <Hint tone="danger" className="mx-4 mb-3">
          {error}
        </Hint>
      )}
      <div className="min-h-0 flex-1 overflow-auto px-2 pb-3">
        {entries === null ? (
          <Loading>{t('Einen Moment …')}</Loading>
        ) : entries.length === 0 ? (
          <EmptyState
            compact
            art={<NyuScene name="sleepy" />}
            title={t('Nichts im Autostart')}
            body={t('Dein Computer startet ganz ohne Mitläufer. Schön ruhig.')}
          />
        ) : (
          KINDS.map(({ id, label }) => {
            const group = byKind(id);
            if (group.length === 0) return null;
            return (
              <section key={id} aria-labelledby={`autostart-${id}`} className="mb-3">
                <h2 id={`autostart-${id}`} className="sweep-group-title">
                  {t(label)} <span className="tabular-nums">{group.length}</span>
                </h2>
                <ul className="flex flex-col gap-0.5">
                  {group.map((entry) => (
                    <li key={entry.id} className="sweep-row-with-switch">
                      <Row
                        selected={entry.id === selectedId}
                        onSelect={() => setSelectedId(entry.id)}
                      >
                        <ProgramIcon load={iconOf(entry)} />
                        <span className="min-w-0 flex-1">
                          <span
                            className="block truncate font-semibold"
                            data-off={entry.enabled ? undefined : ''}
                          >
                            {entry.name}
                          </span>
                          <span className="mt-0.5 flex">
                            {entry.enabled ? (
                              <Tag tone={IMPACT[entry.impact].tone}>
                                {t(IMPACT[entry.impact].label)}
                              </Tag>
                            ) : (
                              <span className="text-meta text-muted">{t('Startet nicht mit')}</span>
                            )}
                          </span>
                        </span>
                      </Row>
                      <Switch
                        size="sm"
                        checked={entry.enabled}
                        disabled={pending === entry.id}
                        onChange={(on) => set(entry, on)}
                        label={t('{name} beim Anmelden starten', { name: entry.name })}
                      />
                    </li>
                  ))}
                </ul>
              </section>
            );
          })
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
          <AutostartDetail
            key={selected.id}
            entry={selected}
            pending={pending === selected.id}
            onSet={(on) => set(selected, on)}
            onBack={() => setSelectedId(null)}
            onRemoved={() => {
              setSelectedId(null);
              load();
            }}
          />
        ) : (
          <EmptyState
            className="h-full"
            art={<NyuScene name="pick" />}
            title={t('Was soll mitstarten?')}
            body={t(
              'Schalte aus, was du beim Anmelden nicht brauchst. Aus heißt nur: startet nicht mehr mit. Das Programm bleibt installiert.',
            )}
          />
        )
      }
    />
  );
}

function AutostartDetail({
  entry,
  pending,
  onSet,
  onBack,
  onRemoved,
}: {
  entry: AutostartEntry;
  pending: boolean;
  onSet: (on: boolean) => void;
  onBack: () => void;
  onRemoved: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [failed, setFailed] = useState<[string, string][]>([]);
  const loadIcon = useCallback(() => iconsApi.programIcon(entry), [entry]);
  const leftover = autostartLeftover(entry);
  const impact = IMPACT[entry.impact];

  const remove = async () => {
    if (!leftover) return;
    setConfirm(false);
    setRemoving(true);
    try {
      // Units and launchd jobs are switched off first, so nothing stays loaded behind the
      // removed file. Not for XDG: there the user file may be the very override that turns it off.
      if (
        entry.enabled &&
        ['systemdUser', 'launchAgentUser', 'launchAgentSystem', 'launchDaemon'].includes(
          entry.place,
        )
      ) {
        await api.autostartSet(entry, false);
      }
      const report = await api.trashPut(entry.name, [leftover]);
      if (report.failed.length) {
        setFailed(report.failed);
      } else {
        toasts.show(t('{name} liegt im Papierkorb.', { name: entry.name }), { tone: 'success' });
        onRemoved();
      }
    } catch (err) {
      if (isCancelled(err)) toasts.show(t('Abgebrochen'));
      else toasts.show(t('Das ging nicht.'), { tone: 'error', detail: errorText(err) });
    } finally {
      setRemoving(false);
    }
  };

  return (
    <article
      aria-labelledby="autostart-detail-title"
      className="mx-auto flex w-full max-w-[46rem] flex-col gap-4 px-6 py-5"
    >
      <BackButton onClick={onBack}>{t('Ganzer Autostart')}</BackButton>
      <header className="flex items-center gap-4">
        <ProgramIcon load={loadIcon} size="lg" />
        <div className="min-w-0">
          <h2 id="autostart-detail-title" className="text-title font-bold break-words">
            {entry.name}
          </h2>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            <StatusPill
              state={entry.enabled ? 'online' : 'offline'}
              label={entry.enabled ? t('Startet mit') : t('Startet nicht mit')}
            />
            {entry.needsAdmin && <Tag tone="warning">{t('Admin')}</Tag>}
          </div>
        </div>
      </header>

      <Card
        title={t('Beim Anmelden starten')}
        subtitle={
          entry.enabled ? t(impact.text) : t('Ist aus. Du kannst es jederzeit wieder einschalten.')
        }
        aside={
          <Switch
            checked={entry.enabled}
            disabled={pending}
            onChange={onSet}
            label={t('{name} beim Anmelden starten', { name: entry.name })}
          />
        }
      >
        <p className="flex items-center gap-2 text-meta text-muted">
          {t('Einfluss auf den Start:')} <Tag tone={impact.tone}>{t(impact.label)}</Tag>
        </p>
      </Card>

      <details className="sweep-details">
        <summary>{t('Technische Details')}</summary>
        <div className="px-5 pb-5">
          <Facts
            rows={[
              [t('Art'), t(PLACES[entry.place])],
              [t('Befehl'), <span className="uwu-mono text-meta break-all">{entry.command}</span>],
              [
                t('Eingetragen in'),
                <span className="uwu-mono text-meta break-all">{entry.location}</span>,
              ],
              [
                t('Programmdatei'),
                entry.exe && <span className="uwu-mono text-meta break-all">{entry.exe}</span>,
              ],
            ]}
          />
        </div>
      </details>

      <Card title={t('Entfernen')}>
        <div className="flex flex-col gap-3">
          {leftover ? (
            <>
              <p className="text-muted">
                {t(
                  'Nimmt den Eintrag ganz aus dem Autostart. Er landet im Papierkorb, von dort holst du ihn zurück.',
                )}
              </p>
              {failed.length > 0 && <FailedList failed={failed} />}
              <div>
                <Button
                  variant="danger"
                  icon={ICONS.delete}
                  busy={removing}
                  onClick={() => setConfirm(true)}
                >
                  {t('Aus dem Autostart entfernen')}
                </Button>
              </div>
            </>
          ) : (
            <p className="text-muted">
              {t('Das gehört zum System oder zu einem Paket. Hier schaltest du es nur aus.')}
            </p>
          )}
        </div>
      </Card>

      <Dialog
        open={confirm}
        onClose={() => setConfirm(false)}
        width="sm"
        padded
        tone="warning"
        title={t('{name} entfernen?', { name: entry.name })}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirm(false)}>
              {t('Behalten')}
            </Button>
            <Button variant="danger" onClick={remove}>
              {t('Entfernen')}
            </Button>
          </>
        }
      >
        <p>
          {t(
            'Das Programm selbst bleibt installiert. Nur der Eintrag kommt in den Papierkorb, du kannst ihn wiederherstellen.',
          )}
        </p>
      </Dialog>
    </article>
  );
}
