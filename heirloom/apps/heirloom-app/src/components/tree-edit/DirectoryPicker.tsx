/* Modified 2026-12-27 for the private family browser. AGPL-3.0-only. */
import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../../lib/i18n';
import { createSearch } from '../tree2d/directory';
import { ghostButton } from './ui';

export interface SourceItem {
  id: string;
  title: string;
  author?: string | null;
  publication?: string | null;
  repository?: string | null;
  notes?: string | null;
}

type Search<T> = (query: string, limit: number, exclude?: ReadonlySet<string>) => T[];
const sourcesByList = new WeakMap<SourceItem[], Search<SourceItem>>();

// The same source array is passed to every event in a profile. Build one index
// for it, on first use. Apollo replaces the array when a source changes.
export function sourceSearch(sources: SourceItem[]) {
  let search = sourcesByList.get(sources);
  if (!search) {
    search = createSearch(sources, s => [s.title, s.author, s.publication, s.repository, s.notes].join(' '));
    sourcesByList.set(sources, search);
  }
  return search;
}

export const PAGE_SIZE = 30;
export function useDirectoryPage<T>(
  items: T[],
  getSearch: (items: T[]) => Search<T>,
  exclude?: ReadonlySet<string>,
) {
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const results = useMemo(() => {
    if (!query.trim() && !exclude?.size) return items;
    return getSearch(items)(query, items.length, exclude);
  }, [getSearch, items, query, exclude]);
  // A deletion or an edit can shrink the result set on the last page.
  const current = Math.min(page, Math.max(0, Math.ceil(results.length / PAGE_SIZE) - 1));
  const offset = current * PAGE_SIZE;
  return {
    query,
    filter(value: string) { setQuery(value); setPage(0); },
    rows: results.slice(offset, offset + PAGE_SIZE),
    page: current,
    count: results.length,
    setPage,
  };
}

export function PageControls({ page, count, setPage, disabled }: {
  page: number;
  count: number;
  setPage(page: number): void;
  disabled?: boolean;
}) {
  const { lang } = useI18n();
  if (count <= PAGE_SIZE) return null;
  const start = page * PAGE_SIZE;
  return (
    <div className="flex flex-wrap items-center justify-between text-sm">
      <button type="button" className={ghostButton} disabled={disabled || !page}
        onClick={() => setPage(page - 1)}>{lang === 'fr' ? 'Précédent' : 'Previous'}</button>
      <span role="status" className="tabular-nums">
        {start + 1}–{Math.min(start + PAGE_SIZE, count)} / {count}
      </span>
      <button type="button" className={ghostButton} disabled={disabled || start + PAGE_SIZE >= count}
        onClick={() => setPage(page + 1)}>{lang === 'fr' ? 'Suivant' : 'Next'}</button>
    </div>
  );
}

interface PickerProps<T> {
  items: T[];
  getSearch(items: T[]): Search<T>;
  label: string;
  placeholder: string;
  format(item: T): string;
  exclude?: ReadonlySet<string>;
  selected?: T;
  onSelect(id: string): void;
  className: string;
  disabled?: boolean;
}

function PickerDialog<T extends { id: string }>({
  items, getSearch, label, placeholder, exclude, selected, format, onSelect, dismiss,
}: PickerProps<T> & { dismiss(): void }) {
  const { lang, t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const listing = useDirectoryPage(items, getSearch, exclude);
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    element.querySelector('input')?.focus();
    return () => element.close();
  }, []);
  const choose = (id: string) => {
    dismiss();
    onSelect(id);
  };
  return (
    <dialog className="family-search" ref={dialog} aria-labelledby={titleId}
      onCancel={dismiss}
      onClick={e => { if (e.target === dialog.current) dismiss(); }}
      // Keep the drawer's separate Escape handler and Tab trap out of the
      // native modal. Escape should also dismiss a nonempty search field.
      onKeyDown={e => {
        e.stopPropagation();
        if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
          e.preventDefault();
          dismiss();
        }
      }}>
      <div>
        <div className="family-row">
          <h2 id={titleId}>{label}</h2>
          <button type="button" onClick={dismiss}>{t('close')}</button>
        </div>
        <input type="search" autoComplete="off" spellCheck={false}
          aria-label={placeholder} placeholder={placeholder}
          value={listing.query} onChange={e => listing.filter(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && listing.count === 1) {
              e.preventDefault();
              choose(listing.rows[0].id);
            }
          }} />
        <PageControls {...listing} />
        <div className="family-results" key={listing.query + '/' + listing.page}>
          {selected && !listing.query && (
            <button type="button" onClick={() => choose('')}>
              {lang === 'fr' ? 'Effacer la sélection' : 'Clear selection'}
            </button>
          )}
          {!listing.count && <p role="status">{lang === 'fr' ? 'Aucun résultat' : 'No matches'}</p>}
          {listing.rows.map(item => (
            <button key={item.id} type="button" aria-current={selected?.id === item.id || undefined}
              onClick={() => choose(item.id)}>{format(item)}</button>
          ))}
        </div>
      </div>
    </dialog>
  );
}

// Keep native controls for short lists. A closed large picker mounts one
// button, regardless of how many relatives or sources are available.
export function DirectoryPicker<T extends { id: string }>(props: PickerProps<T>) {
  const [open, setOpen] = useState(false);
  const { items, exclude, selected, label, className, disabled, format, onSelect } = props;
  if (items.length <= PAGE_SIZE) {
    return (
      <select className={className} aria-label={label} disabled={disabled}
        value={selected?.id ?? ''} onChange={e => onSelect(e.target.value)}>
        <option value="">{label}</option>
        {items.map(item => !exclude?.has(item.id) && (
          <option key={item.id} value={item.id}>{format(item)}</option>
        ))}
      </select>
    );
  }
  return (
    <>
      <button type="button" className={className} disabled={disabled} aria-haspopup="dialog"
        aria-label={selected ? label + ' ' + format(selected) : label}
        onClick={() => setOpen(true)}>{selected ? format(selected) : label}</button>
      {open && !disabled && <PickerDialog {...props} dismiss={() => setOpen(false)} />}
    </>
  );
}
