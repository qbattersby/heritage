/* Modified 2026-12-27 for the private family browser. AGPL-3.0-only. */
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useMutation, useQuery } from '@apollo/client/react';
import { useState } from 'react';
import { icons } from '../../lib/icons';
import { useI18n } from '../../lib/i18n';
import { useNotify } from '../../lib/notify';
import { SourceUsage, useUsage, type OpenRecord } from './SourceUsage';
import { writeError } from './editorWrites';
import {
  CREATE_SOURCE,
  DELETE_SOURCE,
  TREE_SOURCES,
  UPDATE_SOURCE,
} from './operations';
import type { CreateSourceInput } from '../../generated/graphql';
import { fieldClass, ghostButton, ReadStatus, smallButton } from './ui';
import { PAGE_SIZE, PageControls, sourceSearch, useDirectoryPage, type SourceItem } from './DirectoryPicker';

const REFETCH = ['TreeSources', 'PersonDetail', 'UnionDetail'];

export type SourceFields = Omit<CreateSourceInput, 'treeId'>;

// Web references stay readable in the existing notes field, including in
// exports. Recognize only our own two-line prefix when editing a saved record.
function webDetails(notes = '') {
  const match = /^URL (https?:\/\/\S+)\n(?:(?:Accessed|Consulté le) (\d{4}-\d{2}-\d{2})\n)?(?:\n|$)/i.exec(notes + '\n');
  return match ? { url: match[1], date: match[2] ?? '', notes: notes.slice(match[0].length) } :
    { url: '', date: '', notes };
}

export function SourceForm({ initial, busy, onSubmit, onCancel, children, submitLabel }: {
  initial?: SourceItem;
  busy: boolean;
  onSubmit(values: SourceFields): void;
  onCancel(): void;
  children?: React.ReactNode;
  submitLabel?: string;
}) {
  const { t, lang } = useI18n();
  const fr = lang === 'fr';
  const web = webDetails(initial?.notes ?? '');
  const [address, setAddress] = useState(web.url);
  const [error, setError] = useState('');
  return (
    <form className="source-form" autoComplete="off" onInput={() => setError('')} onSubmit={event => {
      event.preventDefault();
      if (busy) return;
      const values = new FormData(event.currentTarget);
      const field = (key: string) => String(values.get(key) ?? '');
      const title = field('title').trim();
      const url = address.trim();
      if (!title) return setError(fr ? 'Ajoutez un titre.' : 'Enter a title.');
      if (url) {
        try {
          const parsed = new URL(url);
          if (!/^https?:\/\//i.test(url) || /[\s\\<>"']/.test(url) || parsed.username || parsed.password) throw Error();
        } catch {
          return setError(fr ? 'Utilisez une adresse http ou https sans identifiants.' :
            'Use an http or https address without a username or password.');
        }
      }
      const date = field('date');
      const reference = url && ['URL ' + url, date && (fr ? 'Consulté le ' : 'Accessed ') + date].filter(Boolean).join('\n');
      const notes = [reference, field('notes')].filter(Boolean).join('\n\n');
      if (notes.length > 20000) return setError(fr ? 'Raccourcissez les notes ou le lien.' : 'Shorten the notes or the link.');
      setError('');
      onSubmit({ title, author: field('author') || null, publication: field('publication') || null,
        repository: field('repository') || null, notes: notes || null });
    }}>
      <fieldset disabled={busy}>
        <label>{t('titleL')}<input name="title" required maxLength={500} defaultValue={initial?.title ?? ''} /></label>
        <label>{fr ? 'Adresse web' : 'Web address'}
          <input type="url" name="url" placeholder="https://" spellCheck={false} autoCapitalize="none"
            value={address} onChange={e => setAddress(e.target.value)} />
        </label>
        {address.trim() && <label>{fr ? 'Consulté le' : 'Date accessed'}
          <input type="date" name="date" defaultValue={web.date} /></label>}
        <div className="source-pair">
          <label>{t('authorL')}<input name="author" maxLength={500} defaultValue={initial?.author ?? ''} /></label>
          <label>{t('publicationL')}<input name="publication" maxLength={500} defaultValue={initial?.publication ?? ''} /></label>
        </div>
        <details open={!!initial || !submitLabel}>
          <summary className="record-disclosure">{fr ? 'Dépôt et notes' : 'Repository and notes'}</summary>
          <label>{t('repositoryL')}<input name="repository" maxLength={500} defaultValue={initial?.repository ?? ''} /></label>
          <label>{t('notesL')}<textarea name="notes" maxLength={20000} rows={3} defaultValue={web.notes} /></label>
        </details>
        {children}
      </fieldset>
      {error && <p role="alert">{error}</p>}
      <footer className="source-actions">
        <button type="button" disabled={busy} onClick={onCancel}>{t('cancel')}</button>
        <button type="submit" disabled={busy} className="family-primary">{busy ? t('submitting') : submitLabel ?? t('save')}</button>
      </footer>
    </form>
  );
}

export function SourcesPanel({ treeId, readOnly, isAdmin, openPerson, openUnion }: OpenRecord & { treeId: string; readOnly: boolean; isAdmin: boolean }) {
  const { t, lang } = useI18n();
  const { confirm, message } = useNotify();
  const fail = (error: unknown) => message.error(writeError(error, lang));
  const { data, loading, refetch, error } = useQuery(TREE_SOURCES, {
    variables: { id: treeId },
    fetchPolicy: readOnly ? 'no-cache' : 'cache-first',
  });
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [createSource, createState] = useMutation(CREATE_SOURCE, {
    refetchQueries: REFETCH,
  });
  const [updateSource, updateState] = useMutation(UPDATE_SOURCE, {
    refetchQueries: REFETCH,
  });
  const [deleteSource, deleteState] = useMutation(DELETE_SOURCE, {
    refetchQueries: REFETCH, awaitRefetchQueries: true,
  });

  const sources = data?.tree?.sources ?? [];
  const listing = useDirectoryPage(sources, sourceSearch);
  const usage = useUsage(treeId, listing.rows, !!listing.query);
  const searchLabel = lang === 'fr' ? 'Rechercher une source' : 'Search sources';
  if (error || !data?.tree) return <ReadStatus loading={loading} retry={refetch} />;
  // Keep the active form on its page and its row, even when an action on a
  // neighbouring entry would otherwise remove the last item on this page.
  const editing = !readOnly && listing.rows.some(source => source.id === editingId);
  const busy = !readOnly && (editing || adding || loading || deleteState.loading ||
    createState.loading || updateState.loading);

  return (
    <div>
      {!readOnly && !adding && (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setAdding(true);
            setEditingId(null);
          }}
          className={`${smallButton} mb-3 w-full`}
        >
          <FontAwesomeIcon icon={icons.plus} className="mr-1" />
          {t('addSource')}
        </button>
      )}
      {!readOnly && adding && (
        <div className="mb-3">
          <SourceForm
            busy={createState.loading}
            onCancel={() => setAdding(false)}
            onSubmit={(values) =>
              void createSource({
                variables: {
                  input: { treeId, ...values },
                },
              }).then(() => {
                setAdding(false);
                listing.filter('');
              }).catch(fail)
            }
          />
        </div>
      )}

      {sources.length === 0 && !adding && (
        <p className="text-sm text-stone-400 dark:text-stone-500">
          {t('noSources')}
        </p>
      )}

      {(sources.length > PAGE_SIZE || listing.query) && (
        <div className="mb-3">
          <input type="search" autoComplete="off" spellCheck={false}
            className={fieldClass} placeholder={searchLabel} aria-label={searchLabel}
            value={listing.query} disabled={busy}
            onChange={e => listing.filter(e.target.value)} />
          <PageControls {...listing} disabled={busy} />
          {!listing.count && <p role="status">{lang === 'fr' ? 'Aucun résultat' : 'No matches'}</p>}
        </div>
      )}
      {usage.failed && <button type="button" className="source-usage-retry" onClick={usage.retry}>
        {lang === 'fr' ? 'Nombre de citations indisponible. Réessayer' : 'Citation counts unavailable. Try again'}
      </button>}
      <div className="flex flex-col gap-2">
        {listing.rows.map((source) =>
          editing && editingId === source.id ? (
            <SourceForm
              key={source.id}
              initial={source}
              busy={updateState.loading}
              onCancel={() => setEditingId(null)}
              onSubmit={(values) =>
                void updateSource({
                  variables: { id: source.id, input: values },
                }).then(() => setEditingId(null)).catch(fail)
              }
            />
          ) : (
            <div
              key={source.id}
              className="source-entry rounded-xl bg-stone-50 p-3 text-sm dark:bg-stone-800/70"
            >
              <div className="source-heading">
                <FontAwesomeIcon icon={icons.book} />
                <div className="min-w-0">
                  <p className="font-semibold text-[15px] leading-5 text-stone-800 dark:text-stone-100">
                    {source.title}
                  </p>
                  {source.author && (
                    <p className="text-xs text-stone-500 dark:text-stone-400">
                      {source.author}
                    </p>
                  )}
                </div>
                {!readOnly && <div className="flex shrink-0 gap-0.5">
                  <button
                    type="button"
                    disabled={busy}
                    aria-label={(lang === 'fr' ? 'Modifier ' : 'Edit ') + source.title}
                    onClick={() => setEditingId(source.id)}
                    className={ghostButton}
                  >
                    <FontAwesomeIcon icon={icons.pen} />
                  </button>
                  {isAdmin && <button
                    type="button"
                    disabled={busy}
                    aria-label={(lang === 'fr' ? 'Supprimer ' : 'Delete ') + source.title}
                    onClick={() => {
                      void confirm(t('confirmDeleteSource'), {
                        danger: true,
                      }).then((ok) => {
                        if (ok) {
                          void deleteSource({ variables: { id: source.id } }).catch(fail);
                        }
                      });
                    }}
                    className={ghostButton}
                  >
                    <FontAwesomeIcon icon={icons.trash} />
                  </button>}
                </div>}
              </div>
              {source.publication && <p>{source.publication}</p>}
              {source.repository && <p>{source.repository}</p>}
              {source.notes && <p className="whitespace-pre-wrap">{source.notes}</p>}
              {usage.counts && <SourceUsage treeId={treeId} source={source} count={usage.counts.get(source.id) ?? 0}
                busy={busy} openPerson={openPerson} openUnion={openUnion} />}
            </div>
          ),
        )}
      </div>
    </div>
  );
}
