/**
 * One program up close, and getting rid of it, right in the pane:
 * options → its own uninstaller → leftover search → choosing → Papierkorb → done.
 *
 * "Nur Reste suchen" runs the same flow without the uninstaller. Nothing is
 * deleted here: files go to the system's trash, registry entries into
 * UwUSweep's own Papierkorb, and "Rückgängig" puts everything back.
 */

import {
  Button,
  Card,
  EmptyState,
  Hint,
  ICONS,
  Nyu,
  NyuScene,
  Segmented,
  Spinner,
  Tag,
  Toggle,
} from '@uwusuite/design';
import { useCallback, useEffect, useId, useState, type ReactNode } from 'react';
import {
  api,
  canQuiet,
  errorText,
  formatBytes,
  formatDate,
  iconsApi,
  isCancelled,
  isRegistry,
  sum,
  type App,
  type Failure,
  type Leftover,
  type PlatformInfo,
  type ScanLevel,
  type SweepReport,
} from '../lib/api';
import { t } from '../lib/i18n';
import { useSettings } from '../lib/settings';
import { toasts } from '../lib/toasts';
import { AppTags, BackButton, Facts, FailedList, ProgramIcon, sourceLabel } from './common';

type Mode = 'uninstall' | 'leftovers';

type Step =
  | { kind: 'idle' }
  | { kind: 'uninstalling' }
  | { kind: 'scanning' }
  | { kind: 'review'; found: Leftover[] }
  | { kind: 'sweeping' }
  | { kind: 'done'; report: SweepReport; restored: boolean }
  | { kind: 'cancelled' }
  | { kind: 'failed'; message: string };

const key = (item: Leftover) => `${item.kind}\u0000${item.path}\u0000${item.value ?? ''}`;

export function ProgramDetail({
  app,
  info,
  onBack,
  onBusy,
  onChanged,
}: {
  app: App;
  info: PlatformInfo | null;
  onBack: () => void;
  /** The flow runs: the list keeps this program chosen. */
  onBusy: (busy: boolean) => void;
  /** The program was uninstalled: read the list again. */
  onChanged: () => void;
}) {
  const settings = useSettings();
  const [mode, setMode] = useState<Mode>('uninstall');
  const [step, setStep] = useState<Step>({ kind: 'idle' });
  const [level, setLevel] = useState<ScanLevel>(settings.scanLevel);
  const [restorePoint, setRestorePoint] = useState(settings.restorePoint);
  const [quiet, setQuiet] = useState(false);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [changed, setChanged] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const loadIcon = useCallback(() => iconsApi.appIcon(app.id), [app.id]);

  const running = ['uninstalling', 'scanning', 'sweeping'].includes(step.kind);
  useEffect(() => onBusy(step.kind !== 'idle'), [step.kind, onBusy]);
  useEffect(() => () => onBusy(false), [onBusy]);

  const restorePointShown = Boolean(info?.restorePointSupported);
  const macBundle = app.source.kind === 'macApp';

  const scan = async () => {
    setStep({ kind: 'scanning' });
    try {
      const found = await api.leftoversScan(app.id, level);
      setChosen(new Set(found.filter((item) => item.confidence === 'high').map(key)));
      setStep({ kind: 'review', found });
    } catch (error) {
      setStep({ kind: 'failed', message: errorText(error) });
    }
  };

  const start = async (next: Mode) => {
    setMode(next);
    if (next === 'leftovers') return scan();
    setStep({ kind: 'uninstalling' });
    try {
      const result = await api.uninstallStart(
        app.id,
        quiet && canQuiet(app),
        restorePointShown && restorePoint,
      );
      setChanged(true);
      if (result.restorePointError) {
        toasts.show(t('Der Wiederherstellungspunkt ging nicht. Ich habe trotzdem weitergemacht.'), {
          tone: 'error',
          detail: result.restorePointError,
        });
      }
    } catch (error) {
      if (isCancelled(error)) return setStep({ kind: 'cancelled' });
      return setStep({ kind: 'failed', message: errorText(error) });
    }
    await scan();
  };

  const sweep = async (found: Leftover[]) => {
    const items = found.filter((item) => chosen.has(key(item)));
    setStep({ kind: 'sweeping' });
    try {
      const report = await api.trashPut(app.name, items);
      setStep({ kind: 'done', report, restored: false });
    } catch (error) {
      setStep({ kind: 'failed', message: errorText(error) });
    }
  };

  const undo = async (report: SweepReport) => {
    setUndoing(true);
    const failed: Failure[] = [];
    for (const batch of report.batches) {
      try {
        failed.push(...(await api.trashRestore(batch.id)));
      } catch (error) {
        failed.push([batch.appName, errorText(error)]);
      }
    }
    setUndoing(false);
    if (failed.length) {
      toasts.show(t('{count} Sachen konnte ich nicht zurücklegen.', { count: failed.length }), {
        tone: 'error',
        detail: failed.map(([path, why]) => `${path}: ${why}`).join('\n'),
      });
    } else {
      toasts.show(t('Alles wieder an seinem Platz.'), { tone: 'success' });
    }
    setStep({ kind: 'done', report, restored: true });
  };

  /** Back to the program, or to the list when it is gone. */
  const finish = () => {
    setStep({ kind: 'idle' });
    if (changed) {
      onChanged();
      onBack();
    }
  };

  return (
    <article
      aria-labelledby="detail-title"
      className="mx-auto flex w-full max-w-[46rem] flex-col gap-4 px-6 py-5"
    >
      <BackButton onClick={onBack}>{t('Alle Programme')}</BackButton>
      <header className="flex items-center gap-4">
        <ProgramIcon load={loadIcon} size="lg" />
        <div className="min-w-0">
          <h2 id="detail-title" className="text-title font-bold break-words">
            {app.name}
          </h2>
          <p className="text-meta text-muted">
            {[app.publisher, app.version && t('Version {version}', { version: app.version })]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <div className="mt-2">
            <AppTags app={app} />
          </div>
        </div>
      </header>

      <Card>
        <Facts
          rows={[
            [t('Größe'), formatBytes(app.size)],
            [t('Installiert am'), formatDate(app.installedOn)],
            [t('Herkunft'), sourceLabel(app.source)],
            [
              t('Ordner'),
              app.installDir && (
                <span className="uwu-mono text-meta break-all">{app.installDir}</span>
              ),
            ],
          ]}
        />
      </Card>

      {step.kind === 'idle' ? (
        <Card title={t('Entfernen')} icon={ICONS.delete}>
          <div className="flex flex-col gap-4">
            <p className="text-muted">
              {t(
                'Ich starte das Deinstallationsprogramm von {name} und suche danach nach Resten. Was ich finde, landet im Papierkorb, nicht im Nichts.',
                { name: app.name },
              )}
            </p>
            <div className="flex flex-col gap-1.5">
              <span className="text-meta font-semibold text-muted" aria-hidden>
                {t('Suchtiefe')}
              </span>
              <Segmented
                label={t('Suchtiefe')}
                value={level}
                onChange={setLevel}
                options={[
                  { value: 'safe', label: t('Sicher') },
                  { value: 'deep', label: t('Gründlich') },
                ]}
              />
              <p className="text-meta text-muted">
                {level === 'safe'
                  ? t('Nur Orte, die genau nach dem Programm heißen.')
                  : t('Auch ähnliche Namen und Systemorte. Findet mehr, schau genauer hin.')}
              </p>
            </div>
            {restorePointShown && (
              <Toggle
                checked={restorePoint}
                onChange={setRestorePoint}
                label={t('Wiederherstellungspunkt anlegen')}
                description={t('Damit kannst du Windows auf den Stand von vorher zurücksetzen.')}
              />
            )}
            {canQuiet(app) && (
              <Toggle
                checked={quiet}
                onChange={setQuiet}
                label={t('Unbeaufsichtigt')}
                description={t('Ohne Rückfragen des Programms deinstallieren.')}
              />
            )}
            {app.needsAdmin && (
              <Hint tone="warning">
                {t('Dafür brauche ich gleich Admin-Rechte. Dein System fragt dich danach.')}
              </Hint>
            )}
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" icon={ICONS.delete} onClick={() => start('uninstall')}>
                {t('Deinstallieren')}
              </Button>
              <Button variant="secondary" icon={ICONS.search} onClick={() => start('leftovers')}>
                {t('Nur Reste suchen')}
              </Button>
            </div>
          </div>
        </Card>
      ) : (
        <Card
          title={mode === 'uninstall' ? t('Deinstallieren') : t('Reste suchen')}
          icon={mode === 'uninstall' ? ICONS.delete : ICONS.search}
          aria-live="polite"
        >
          {step.kind === 'uninstalling' && (
            <Progress>
              {macBundle
                ? t('Ich lege die App in den Papierkorb …')
                : t(
                    'Das Deinstallationsprogramm läuft. Schau nach seinem Fenster, es braucht vielleicht deine Antwort.',
                  )}
            </Progress>
          )}
          {step.kind === 'scanning' && <Progress>{t('Ich suche nach Resten …')}</Progress>}
          {step.kind === 'sweeping' && <Progress>{t('Ich räume auf …')}</Progress>}
          {step.kind === 'review' && (
            <Review
              found={step.found}
              chosen={chosen}
              setChosen={setChosen}
              appName={app.name}
              onSweep={() => sweep(step.found)}
              onSkip={finish}
            />
          )}
          {step.kind === 'done' && (
            <Done
              report={step.report}
              restored={step.restored}
              undoing={undoing}
              onUndo={() => undo(step.report)}
              onFinish={finish}
            />
          )}
          {step.kind === 'cancelled' && (
            <EmptyState
              compact
              art={<NyuScene name="sleepy" />}
              title={t('Abgebrochen')}
              body={t('Alles gut, es wurde nichts verändert.')}
              action={
                <Button variant="primary" onClick={finish}>
                  {t('Schließen')}
                </Button>
              }
            />
          )}
          {step.kind === 'failed' && (
            <div className="flex flex-col gap-3">
              <Hint tone="danger">{step.message}</Hint>
              {mode === 'uninstall' && (
                <p>
                  {t('Du kannst trotzdem nach Resten suchen, falls schon etwas entfernt wurde.')}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <Button variant="primary" icon={ICONS.search} onClick={scan}>
                  {t('Reste suchen')}
                </Button>
                <Button variant="secondary" onClick={finish}>
                  {t('Schließen')}
                </Button>
              </div>
            </div>
          )}
          {running && (
            <p className="mt-1 text-caption text-muted">
              {t('Du kannst UwUSweep währenddessen offen lassen.')}
            </p>
          )}
        </Card>
      )}
    </article>
  );
}

function Progress({ children }: { children: ReactNode }) {
  return (
    <div role="status" className="flex items-center gap-3 py-2">
      <Spinner />
      <span>{children}</span>
    </div>
  );
}

function Review({
  found,
  chosen,
  setChosen,
  appName,
  onSweep,
  onSkip,
}: {
  found: Leftover[];
  chosen: Set<string>;
  setChosen: (update: (old: Set<string>) => Set<string>) => void;
  appName: string;
  onSweep: () => void;
  onSkip: () => void;
}) {
  if (found.length === 0) {
    return (
      <EmptyState
        compact
        art={<NyuScene name="done" />}
        title={t('Nichts übrig geblieben')}
        body={t('{name} hat sauber hinter sich aufgeräumt. Yay!', { name: appName })}
        action={
          <Button variant="primary" onClick={onSkip}>
            {t('Fertig')}
          </Button>
        }
      />
    );
  }
  const picked = found.filter((item) => chosen.has(key(item)));
  const toggle = (item: Leftover, on: boolean) =>
    setChosen((old) => {
      const next = new Set(old);
      if (on) next.add(key(item));
      else next.delete(key(item));
      return next;
    });
  return (
    <div className="flex flex-col gap-4">
      <p>
        {t('{count} Reste gefunden. Sichere Treffer sind schon ausgewählt.', {
          count: found.length,
        })}
      </p>
      {found.some((item) => item.confidence === 'medium') && (
        <Hint tone="warning">
          {t(
            'Unsichere Treffer sind nicht ausgewählt: Ihr Name passt nur teilweise. Schau sie dir an, bevor du sie mitnimmst.',
          )}
        </Hint>
      )}
      <LeftoverGroup
        title={t('Dateien und Ordner')}
        items={found.filter((item) => !isRegistry(item.kind))}
        chosen={chosen}
        onToggle={toggle}
      />
      <LeftoverGroup
        title={t('Registry')}
        items={found.filter((item) => isRegistry(item.kind))}
        chosen={chosen}
        onToggle={toggle}
      />
      <div className="flex flex-wrap items-center gap-2 border-t border-hairline pt-4">
        <span className="mr-auto text-meta text-muted tabular-nums" aria-live="polite">
          {t('{count} ausgewählt · {size}', {
            count: picked.length,
            size: formatBytes(sum(picked.map((item) => item.size))) || '0 B',
          })}
        </span>
        <Button variant="secondary" onClick={onSkip}>
          {t('Nichts wegräumen')}
        </Button>
        <Button
          variant="primary"
          icon={ICONS.delete}
          disabled={picked.length === 0}
          onClick={onSweep}
        >
          {t('In den Papierkorb')}
        </Button>
      </div>
    </div>
  );
}

function Done({
  report,
  restored,
  undoing,
  onUndo,
  onFinish,
}: {
  report: SweepReport;
  restored: boolean;
  undoing: boolean;
  onUndo: () => void;
  onFinish: () => void;
}) {
  const moved = report.batches.flatMap((batch) => batch.items);
  return (
    <div className="flex flex-col items-center gap-3 py-2 text-center">
      <Nyu pose={restored ? 'zwinkert' : 'jubelt'} size={140} />
      <h3 className="text-section font-bold" role="status">
        {restored
          ? t('Rückgängig gemacht')
          : t('{count} Reste im Papierkorb', { count: moved.length })}
      </h3>
      {!restored && (
        <p className="max-w-[32rem] text-muted">
          {t(
            '{size} frei geworden. Dateien liegen im Papierkorb deines Systems, alles andere in meinem.',
            {
              size: formatBytes(sum(moved.map((item) => item.size))) || '0 B',
            },
          )}
        </p>
      )}
      {report.failed.length > 0 && <FailedList failed={report.failed} />}
      <div className="flex flex-wrap justify-center gap-2">
        {!restored && report.batches.length > 0 && (
          <Button variant="secondary" icon={ICONS.undo} busy={undoing} onClick={onUndo}>
            {t('Rückgängig')}
          </Button>
        )}
        <Button variant="primary" onClick={onFinish} disabled={undoing}>
          {t('Fertig')}
        </Button>
      </div>
    </div>
  );
}

function LeftoverGroup({
  title,
  items,
  chosen,
  onToggle,
}: {
  title: string;
  items: Leftover[];
  chosen: Set<string>;
  onToggle: (item: Leftover, on: boolean) => void;
}) {
  const base = useId();
  if (items.length === 0) return null;
  return (
    <fieldset className="flex flex-col gap-0.5">
      <legend className="mb-1.5 text-meta font-semibold text-muted">{title}</legend>
      {items.map((item, index) => {
        const id = `${base}-${index}`;
        return (
          <div
            key={key(item)}
            className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-3 rounded-xl px-2 py-2 hover:bg-elevated"
          >
            <input
              id={id}
              type="checkbox"
              className="sweep-check mt-0.5"
              checked={chosen.has(key(item))}
              onChange={(event) => onToggle(item, event.target.checked)}
            />
            <label htmlFor={id} className="min-w-0">
              <span className="uwu-mono block text-meta break-all">
                {item.path}
                {item.value ? ` → ${item.value}` : ''}
              </span>
              <span className="mt-1 flex flex-wrap items-center gap-1.5 text-caption text-muted">
                {item.confidence === 'medium' && <Tag tone="warning">{t('Unsicher')}</Tag>}
                {item.needsAdmin && <Tag tone="warning">{t('Admin')}</Tag>}
                <span>{item.reason === 'trace' ? t('aus einer Beobachtung') : item.reason}</span>
                {item.size != null && <span>· {formatBytes(item.size)}</span>}
              </span>
            </label>
            {!isRegistry(item.kind) && (
              <Button
                variant="ghost"
                size="sm"
                icon={ICONS.folderOpen}
                onClick={() =>
                  api.revealPath(item.path).catch((error) =>
                    toasts.show(t('Das ging nicht.'), {
                      tone: 'error',
                      detail: errorText(error),
                    }),
                  )
                }
              >
                {t('Zeigen')}
              </Button>
            )}
          </div>
        );
      })}
    </fieldset>
  );
}
