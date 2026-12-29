/* Modified 2026-12-27 for the private family browser. AGPL-3.0-only. */
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { saveMessage, type SaveState } from './editorWrites';
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { displayName, type DisplayNameParts } from '../../lib/genealogy';
import { icons } from '../../lib/icons';
import { useI18n } from '../../lib/i18n';

export const fieldClass =
  'w-full rounded-lg border border-stone-200 bg-white px-3 py-2 text-sm text-stone-900 outline-none transition placeholder:text-stone-400 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 dark:border-stone-700 dark:bg-stone-950 dark:text-stone-100 dark:placeholder:text-stone-600';

export const smallButton =
  'rounded-lg bg-linear-to-b from-amber-600 to-amber-700 px-3 py-1.5 text-sm font-medium text-white shadow-sm transition hover:from-amber-500 hover:to-amber-600 disabled:cursor-not-allowed disabled:opacity-40';

export const ghostButton =
  'rounded-lg px-2 py-1 text-xs text-stone-400 transition hover:bg-stone-100 hover:text-stone-600 dark:hover:bg-stone-800';

export function Section({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="mt-5 border-t border-stone-200 pt-4 dark:border-stone-700">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-stone-400">
          {title}
        </h3>
        {action}
      </div>
      {children}
    </section>
  );
}

export function Chip({
  children,
  removeLabel,
  onRemove,
}: {
  children: ReactNode;
  removeLabel: string;
  onRemove?: () => void;
}) {
  return (
    <span className="inline-flex max-w-full items-center gap-1 rounded-xl bg-amber-50 px-2.5 py-1 text-xs text-stone-700 dark:bg-stone-800 dark:text-stone-200">
      {children}
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          className="text-stone-400 transition hover:text-red-600"
          aria-label={removeLabel}
        >
          <FontAwesomeIcon icon={icons.xmark} />
        </button>
      )}
    </span>
  );
}

export const personName = (p?: DisplayNameParts) => displayName(p) || '(?)';

export function ReadStatus({ loading, retry }: { loading: boolean; retry(): Promise<unknown> }) {
  const { lang, t } = useI18n();
  // The query hook owns subsequent loading/error states, including failed retries.
  return (
    <div className="grid min-h-24 place-items-center gap-2 text-sm">
      <p role="status">{loading ? t('submitting') : t('errorGeneric')}</p>
      {!loading && (
        <button type="button" className={smallButton} onClick={() => void retry().catch(() => {})}>
          {lang === 'fr' ? 'Réessayer' : 'Try again'}
        </button>
      )}
    </div>
  );
}

// Scroll inside the drawer only. Keep the title and Close button in place
// and avoid moving the tree page or a field currently being edited.
export function revealInDrawer(item: HTMLElement, alignStart = false) {
  const drawer = item.closest('.family-drawer');
  if (!drawer) return;
  const panel = drawer.getBoundingClientRect();
  const header = drawer.querySelector('.family-row')?.getBoundingClientRect().height ?? 0;
  const bounds = item.getBoundingClientRect();
  const start = bounds.top - panel.top - header - 12;
  const end = bounds.bottom - panel.bottom + 12;
  drawer.scrollTop += alignStart ? start : Math.min(start, Math.max(0, end));
}

export function SaveStatus({ status, retry, discard }: {
  status: SaveState;
  retry(): void;
  discard(): void;
}) {
  const { lang } = useI18n();
  const fr = lang === 'fr';
  const busy = status.dirty || status.saving;
  const notice = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (notice.current && !document.activeElement?.closest('input, textarea, select, button, dialog'))
      revealInDrawer(notice.current);
  }, [busy, status.reason]);
  if (status.reason && !busy) return (
    <div className="record-failure" role="alert" ref={notice}>
      <p>{saveMessage(status.reason, lang)}</p>
      <p>{fr ? 'Les changements sont conservés dans cet onglet jusqu’à son actualisation ou à la déconnexion.' :
        'Your edits are in this tab until you reload or sign out.'}</p>
      <div>
        <button type="button" onClick={retry}>{fr ? 'Réessayer' : 'Retry save'}</button>
        <button type="button" onClick={discard}>{fr ? 'Annuler les changements' : 'Discard changes'}</button>
      </div>
    </div>
  );
  return (
    <div className="record-save" role="status">
      {busy ? (fr ? 'Enregistrement…' : 'Saving…') : status.saved ?
        (fr ? 'Modifications enregistrées' : 'Changes saved') :
        (fr ? 'Enregistrement automatique' : 'Changes save automatically')}
    </div>
  );
}
