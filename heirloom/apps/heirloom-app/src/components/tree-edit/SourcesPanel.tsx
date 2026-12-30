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

function SourceForm({
  initial,
  busy,
  onSubmit,
  onCancel,
}: {
  initial?: SourceItem;
  busy: boolean;
  onSubmit(values: Record<string, unknown>): void;
  onCancel(): void;
}) {
  const { t } = useI18n();
  const [title, setTitle] = useState(initial?.title ?? '');
  const [author, setAuthor] = useState(initial?.author ?? '');
  const [publication, setPublication] = useState(initial?.publication ?? '');
  const [repository, setRepository] = useState(initial?.repository ?? '');
  const [notes, setNotes] = useState(initial?.notes ?? '');

  return (
    <form
      className="flex flex-col gap-2 rounded-xl bg-amber-50/60 p-3 dark:bg-stone-800/60"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit({
          title,
          author: author || null,
          publication: publication || null,
          repository: repository || null,
          notes: notes || null,
        });
      }}
    >
      <input
        required
        aria-label={t('titleL')}
        placeholder={t('titleL')}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        className={fieldClass}
      />
      <input
        aria-label={t('authorL')}
        placeholder={t('authorL')}
        value={author}
        onChange={(e) => setAuthor(e.target.value)}
        className={fieldClass}
      />
      <input
        aria-label={t('publicationL')}
        placeholder={t('publicationL')}
        value={publication}
        onChange={(e) => setPublication(e.target.value)}
        className={fieldClass}
      />
      <input
        aria-label={t('repositoryL')}
        placeholder={t('repositoryL')}
        value={repository}
        onChange={(e) => setRepository(e.target.value)}
        className={fieldClass}
      />
      <textarea
        aria-label={t('notesL')}
        placeholder={t('notesL')}
        rows={2}
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        className={fieldClass}
      />
      <div className="flex gap-2">
        <button type="submit" disabled={busy} className={smallButton}>
          {busy ? t('submitting') : t('save')}
        </button>
        <button type="button" disabled={busy} onClick={onCancel} className={ghostButton}>
          {t('cancel')}
        </button>
      </div>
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
                  input: { treeId, ...values } as unknown as CreateSourceInput,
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
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-medium text-stone-800 dark:text-stone-100">
                    <FontAwesomeIcon icon={icons.book} className="mr-1.5" />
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
