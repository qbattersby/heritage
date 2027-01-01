/* Heritage. AGPL-3.0-only. */
import { useEffect, useId, useState } from 'react';
import { useI18n } from '../../lib/i18n';
import { enumLabel, displayName } from '../../lib/genealogy';
import { Icon } from '../Header';
import './source-usage.css';

export type OpenRecord = {
  openPerson(person: string, event: string): void;
  openUnion(union: string, event: string): void;
};
type Count = { id: string; count: number };
type Entry = {
  id: string; page: string | null; eventId: string; type: string; dateValue: string | null;
  personId: string | null; unionId: string | null; names: { firstName: string | null; lastName: string | null }[];
};
type Page = { entries: Entry[]; more: boolean };
const path = (id: string) => '/api/trees/' + encodeURIComponent(id) + '/sources/';
async function read<T>(url: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal, cache: 'no-store', credentials: 'same-origin', redirect: 'error' });
  if (!response.ok) throw Error();
  return response.json();
}

// Keep the counts off the profile, source picker and initial tree reads.
// Request one batch for the visible page, with a short delay while filtering.
export function useUsage(treeId: string, rows: { id: string }[], filtering: boolean) {
  const ids = rows.map(row => row.id).join(',');
  const url = path(treeId) + 'usage?ids=' + encodeURIComponent(ids);
  const [result, setResult] = useState<{ url: string; counts?: Map<string, number> }>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!ids) return;
    const task = new AbortController();
    const timer = window.setTimeout(() => {
      void read<Count[]>(url, task.signal).then(data => {
        if (!task.signal.aborted) setResult({ url, counts: new Map(data.map(row => [row.id, row.count])) });
      }).catch(() => { if (!task.signal.aborted) setResult({ url }); });
    }, filtering ? 180 : 0);
    return () => { clearTimeout(timer); task.abort(); };
  }, [ids, url, filtering, retry]);
  const active = result?.url === url ? result : undefined;
  return { counts: active?.counts, failed: !!active && !active.counts, retry() {
    setResult(undefined);
    setRetry(value => value + 1);
  } };
}

export function SourceUsage({ treeId, source, count, busy, openPerson, openUnion }: OpenRecord & {
  treeId: string; source: { id: string; title: string }; count: number; busy: boolean;
}) {
  const fr = useI18n().lang === 'fr';
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState<Page>();
  const [error, setError] = useState(false);
  const [cursor, setCursor] = useState('');
  const [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(false);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const task = new AbortController();
    setError(false);
    setLoading(true);
    const url = path(treeId) + encodeURIComponent(source.id) + '/citations' + (cursor ? '?after=' + encodeURIComponent(cursor) : '');
    void read<Page>(url, task.signal).then(result => {
      if (!task.signal.aborted) setPage(previous => ({
        entries: [...(cursor && previous ? previous.entries : []), ...result.entries], more: result.more,
      }));
    }).catch(() => { if (!task.signal.aborted) setError(true); })
      .finally(() => { if (!task.signal.aborted) setLoading(false); });
    return () => task.abort();
  }, [treeId, source.id, cursor, retry, open]);

  const label = count + (count === 1 ? ' citation' : ' citations');
  if (!count) return <small className="source-unused">{fr ? 'Aucune citation' : 'No citations'}</small>;
  return <div className="source-usage">
    <button type="button" disabled={busy} aria-expanded={open} aria-controls={open ? id : undefined}
      aria-label={label + ' · ' + source.title} onClick={() => {
        setOpen(!open); setCursor(''); setPage(undefined);
      }}>{label}<Icon name="down" /></button>
    {open && <div id={id}>
      {page?.entries.map(row => {
        const names = row.names.map(name => displayName(name) || (fr ? 'Sans nom' : 'Unnamed')).join(' & ');
        return <button type="button" key={row.id} disabled={busy} className="source-record" onClick={() => {
          if (row.personId) openPerson(row.personId, row.eventId);
          else if (row.unionId) openUnion(row.unionId, row.eventId);
        }}>
          <span>{names || (fr ? 'Union' : 'Family')}
            <small>{[enumLabel('eventType', row.type, fr ? 'fr' : 'en'), row.dateValue].filter(Boolean).join(' · ')}</small>
            {row.page && <small>{row.page}</small>}
          </span>
          <Icon name="next" />
        </button>;
      })}
      {page && !page.entries.length && <p>{fr ? 'Aucune citation' : 'No citations'}</p>}
      {loading && <p role="status">{fr ? 'Chargement…' : 'Loading…'}</p>}
      {error ? <button type="button" onClick={() => setRetry(n => n + 1)}>
        {fr ? 'Citations indisponibles. Réessayer' : 'Citations unavailable. Try again'}
      </button> : page?.more && <button type="button" disabled={loading} onClick={() => setCursor(page.entries.at(-1)!.id)}>
        {fr ? 'Voir plus de citations' : 'Show more citations'}
      </button>}
    </div>}
  </div>;
}
