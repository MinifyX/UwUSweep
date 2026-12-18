/**
 * Settings as the suite lays them out: sections on the left, rows on the
 * right. Allgemein (language, log), Darstellung, Aufräumen, then About.
 */

import {
  AccentPicker,
  Button,
  Dialog,
  ICONS,
  Icon,
  Segmented,
  SettingRow,
  Switch,
  TEXT_SIZE_CHOICES,
  TEXT_SIZE_LABELS,
} from '@uwusuite/design';
import type { LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { api, errorText, type PlatformInfo } from '../lib/api';
import { N_, t, useLanguage } from '../lib/i18n';
import { TRASH_DAYS, updateSettings, useSettings } from '../lib/settings';
import { toasts } from '../lib/toasts';

const REPO = 'https://github.com/MinifyX/UwUSweep';

type Section = 'general' | 'appearance' | 'cleanup' | 'about';

const SECTIONS: { id: Section; label: string; icon: LucideIcon }[] = [
  { id: 'general', label: N_('Allgemein'), icon: ICONS.settings },
  { id: 'appearance', label: N_('Darstellung'), icon: ICONS.appearance },
  { id: 'cleanup', label: N_('Aufräumen'), icon: ICONS.delete },
  { id: 'about', label: N_('Über UwUSweep'), icon: ICONS.info },
];

export function SettingsDialog({
  open,
  onClose,
  info,
}: {
  open: boolean;
  onClose: () => void;
  info: PlatformInfo | null;
}) {
  const s = useSettings();
  const lang = useLanguage();
  const [section, setSection] = useState<Section>('general');
  const fail = (error: unknown) =>
    toasts.show(t('Das ging nicht.'), { tone: 'error', detail: errorText(error) });

  return (
    <Dialog open={open} onClose={onClose} width="lg" fixedHeight title={t('Einstellungen')}>
      <div className="sweep-settings">
        <nav aria-label={t('Bereiche')} className="flex flex-col gap-0.5">
          {SECTIONS.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-current={section === item.id ? 'page' : undefined}
              onClick={() => setSection(item.id)}
              className="sweep-nav-item"
            >
              <Icon icon={item.icon} size="md" />
              <span className="sweep-nav-label">{t(item.label)}</span>
            </button>
          ))}
        </nav>
        <div className="min-w-0">
          <h3 className="mb-1 text-section font-bold">
            {t(SECTIONS.find((item) => item.id === section)?.label ?? '')}
          </h3>
          {section === 'general' && (
            <>
              <SettingRow label={t('Sprache')}>
                <Segmented
                  label={t('Sprache')}
                  value={s.language}
                  onChange={(language) => updateSettings({ language })}
                  options={[
                    { value: 'system', label: t('System') },
                    { value: 'de', label: 'Deutsch' },
                    { value: 'en', label: 'English' },
                  ]}
                />
              </SettingRow>
              <SettingRow
                label={t('Ausführliches Protokoll')}
                description={t('Schreibt jeden Schritt mit. Hilft, wenn du einen Fehler meldest.')}
              >
                <Switch
                  checked={s.detailedLog}
                  onChange={(detailedLog) => updateSettings({ detailedLog })}
                  label={t('Ausführliches Protokoll')}
                />
              </SettingRow>
              <SettingRow label={t('Protokolle')}>
                <Button
                  variant="secondary"
                  size="sm"
                  icon={ICONS.folderOpen}
                  onClick={() => api.openLogFolder().catch(fail)}
                >
                  {t('Ordner öffnen')}
                </Button>
              </SettingRow>
            </>
          )}
          {section === 'appearance' && (
            <>
              <SettingRow label={t('Design')}>
                <Segmented
                  label={t('Design')}
                  value={s.theme}
                  onChange={(theme) => updateSettings({ theme })}
                  options={[
                    { value: 'system', label: t('System') },
                    { value: 'light', label: t('Hell') },
                    { value: 'dark', label: t('Dunkel') },
                  ]}
                />
              </SettingRow>
              <SettingRow label={t('Kontrast')}>
                <Segmented
                  label={t('Kontrast')}
                  value={s.contrast}
                  onChange={(contrast) => updateSettings({ contrast })}
                  options={[
                    { value: 'system', label: t('System') },
                    { value: 'normal', label: t('Normal') },
                    { value: 'high', label: t('Hoch') },
                  ]}
                />
              </SettingRow>
              <SettingRow label={t('Akzentfarbe')}>
                <AccentPicker
                  label={t('Akzentfarbe')}
                  value={s.accent}
                  onChange={(accent) => updateSettings({ accent })}
                />
              </SettingRow>
              <SettingRow label={t('Textgröße')} wrap>
                <Segmented
                  label={t('Textgröße')}
                  value={s.textSize}
                  onChange={(textSize) => updateSettings({ textSize })}
                  options={TEXT_SIZE_CHOICES.map((value) => ({
                    value,
                    label: TEXT_SIZE_LABELS[lang][value],
                  }))}
                />
              </SettingRow>
              <SettingRow
                label={t('Animationen')}
                description={t('System folgt „Bewegung reduzieren“.')}
              >
                <Segmented
                  label={t('Animationen')}
                  value={s.motion}
                  onChange={(motion) => updateSettings({ motion })}
                  options={[
                    { value: 'system', label: t('System') },
                    { value: 'on', label: t('An') },
                    { value: 'off', label: t('Aus') },
                  ]}
                />
              </SettingRow>
            </>
          )}
          {section === 'cleanup' && (
            <>
              <SettingRow
                label={t('Suchtiefe')}
                description={t('Gründlich findet mehr, aber auch mehr Unsicheres.')}
              >
                <Segmented
                  label={t('Suchtiefe')}
                  value={s.scanLevel}
                  onChange={(scanLevel) => updateSettings({ scanLevel })}
                  options={[
                    { value: 'safe', label: t('Sicher') },
                    { value: 'deep', label: t('Gründlich') },
                  ]}
                />
              </SettingRow>
              <SettingRow
                label={t('Papierkorb aufheben')}
                description={t(
                  'So lange hebe ich Registry- und Autostart-Einträge auf. Dateien liegen im Papierkorb des Systems.',
                )}
                wrap
              >
                <Segmented
                  label={t('Papierkorb aufheben')}
                  value={s.trashDays}
                  onChange={(trashDays) => updateSettings({ trashDays })}
                  options={TRASH_DAYS.map((value) => ({
                    value,
                    label: t('{days} Tage', { days: value }),
                  }))}
                />
              </SettingRow>
              {info?.restorePointSupported && (
                <SettingRow
                  label={t('Wiederherstellungspunkt')}
                  description={t('Vor jeder Deinstallation vorgeschlagen.')}
                >
                  <Switch
                    checked={s.restorePoint}
                    onChange={(restorePoint) => updateSettings({ restorePoint })}
                    label={t('Wiederherstellungspunkt')}
                  />
                </SettingRow>
              )}
            </>
          )}
          {section === 'about' && (
            <dl className="mt-3 grid grid-cols-[max-content_1fr] items-center gap-x-6 gap-y-3 text-body">
              <dt className="text-muted">{t('Version')}</dt>
              <dd className="selectable">{info?.version ?? '–'}</dd>
              <dt className="text-muted">{t('Lizenz')}</dt>
              <dd>GPL-3.0</dd>
              <dt className="text-muted">{t('Quellcode')}</dt>
              <dd>
                <Button
                  variant="ghost"
                  size="sm"
                  icon={ICONS.openExternal}
                  onClick={() => api.openLink(REPO).catch(fail)}
                >
                  github.com/MinifyX/UwUSweep
                </Button>
              </dd>
            </dl>
          )}
        </div>
      </div>
    </Dialog>
  );
}
