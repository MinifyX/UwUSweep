/** Small pieces several views share: program icons, the list/detail frame, pane headers. */

import { Button, Icon, ICONS, Spinner, Tag, cx } from '@uwusuite/design';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { App, Failure, Source } from '../lib/api';
import { t } from '../lib/i18n';

/** "1 Sache" / "3 Sachen". */
export function things(count: number): string {
  return count === 1 ? t('1 Sache') : t('{count} Sachen', { count });
}

/** "Desktop-App", "Store", "Flatpak" … for a source tag. */
export function sourceLabel(source: Source): string {
  switch (source.kind) {
    case 'registry':
      return t('Desktop-App');
    case 'store':
      return t('Store');
    case 'macApp':
      return t('App');
    case 'package':
      return source.manager;
    case 'flatpak':
      return source.user ? t('Flatpak (du)') : 'Flatpak';
    case 'snap':
      return 'Snap';
  }
}

export function AppTags({ app }: { app: App }) {
  return (
    <span className="flex flex-wrap gap-1.5">
      <Tag>{sourceLabel(app.source)}</Tag>
      {app.needsAdmin && <Tag tone="warning">{t('Admin')}</Tag>}
    </span>
  );
}

const ICON_BOX = { sm: 'size-8', md: 'size-10', lg: 'size-16' } as const;

/**
 * A program's real icon, loaded once the row scrolls into view. Without one
 * (none found, not readable, still loading) the neutral app symbol shows.
 */
export function ProgramIcon({
  load,
  size = 'sm',
}: {
  /** Resolves to a `data:` URL or `null`; remembered by `iconsApi`. */
  load: () => Promise<string | null>;
  size?: keyof typeof ICON_BOX;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [broken, setBroken] = useState(false);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    let live = true;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      void load().then((url) => live && setSrc(url));
    });
    observer.observe(node);
    return () => {
      live = false;
      observer.disconnect();
    };
  }, [load]);

  return (
    <span
      ref={ref}
      aria-hidden
      className={cx('sweep-icon grid shrink-0 place-items-center', ICON_BOX[size])}
      data-fallback={!src || broken ? '' : undefined}
    >
      {src && !broken ? (
        <img
          src={src}
          alt=""
          className="size-full object-contain"
          onError={() => setBroken(true)}
        />
      ) : (
        <Icon icon={ICONS.app} size={size === 'lg' ? 'xl' : 'md'} />
      )}
    </span>
  );
}

/**
 * The frame of every view: a list on the left, the chosen thing on the right
 * (like UwUMail). In a narrow window only one shows; `open` says which.
 */
export function SplitView({
  list,
  detail,
  open,
}: {
  list: ReactNode;
  detail: ReactNode;
  /** Something is chosen: a narrow window shows the detail. */
  open: boolean;
}) {
  return (
    <div className="sweep-split" data-open={open ? '' : undefined}>
      <div className="sweep-list">{list}</div>
      <div className="sweep-detail">{detail}</div>
    </div>
  );
}

/** The top of a list pane: title, count, actions, then whatever filters it. */
export function ListHeader({
  id,
  title,
  count,
  actions,
  children,
}: {
  id: string;
  title: ReactNode;
  count?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className="flex flex-col gap-3 px-4 pt-4 pb-3">
      <div className="flex min-h-9 items-center gap-2">
        <h1 id={id} className="text-section font-bold">
          {title}
        </h1>
        {count != null && <span className="text-meta text-muted tabular-nums">{count}</span>}
        {actions && <div className="ml-auto flex items-center gap-1">{actions}</div>}
      </div>
      {children}
    </header>
  );
}

/** A list row that chooses something; `selected` is the one the detail shows. */
export function Row({
  selected,
  onSelect,
  disabled,
  children,
  className,
}: {
  selected: boolean;
  onSelect: () => void;
  disabled?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-current={selected ? 'true' : undefined}
      disabled={disabled}
      onClick={onSelect}
      className={cx('sweep-row', className)}
    >
      {children}
    </button>
  );
}

/** The detail pane's "back to the list" in a narrow window. */
export function BackButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <Button variant="ghost" size="sm" icon={ICONS.back} onClick={onClick} className="sweep-back">
      {children}
    </Button>
  );
}

/** A label and its value, for the facts about one thing. */
export function Facts({ rows }: { rows: [string, ReactNode][] }) {
  const shown = rows.filter(([, value]) => value != null && value !== '');
  return (
    <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-6 gap-y-2.5 text-body">
      {shown.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-muted">{label}</dt>
          <dd className="selectable min-w-0 break-words">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Loading({ children }: { children: ReactNode }) {
  return (
    <div role="status" className="flex items-center gap-3 px-4 py-6 text-meta text-muted">
      <Spinner /> {children}
    </div>
  );
}

/** Paths that could not be moved or put back, and why. */
export function FailedList({ failed }: { failed: Failure[] }) {
  return (
    <div className="w-full text-left">
      <p className="mb-1 flex items-center gap-2 font-semibold text-danger-ink">
        <Icon icon={ICONS.warning} size="sm" />
        {t('Das hat nicht geklappt:')}
      </p>
      <ul className="flex max-h-40 flex-col gap-1 overflow-auto text-meta">
        {failed.map(([path, why]) => (
          <li key={path} className="selectable">
            <span className="uwu-mono break-all">{path}</span>{' '}
            <span className="text-muted">({why === 'cancelled' ? t('abgebrochen') : why})</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
