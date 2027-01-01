/* Modified 2026-12-27 for the private family browser. AGPL-3.0-only. */
import { CombinedGraphQLErrors, ServerError, ServerParseError } from '@apollo/client/errors';
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useAuth, type AuthUser } from '../../lib/auth';
import type { Lang } from '../../lib/i18n';

type Kind = 'person' | 'union';
type Write = () => Promise<unknown>;
type Fields = Record<string, string | null>;
type Submit = (input: Fields) => Promise<unknown>;
type Failure = 'permission' | 'session' | 'invalid' | 'connection' | 'other';
type Store = {
  writes: Map<string, Promise<void>>;
  drafts: Map<string, { fields: Record<string, string>; reason: Failure }>;
};

// Never put a draft, a server message or a retry callback in storage or
// history. Only the same signed-in owner in this tab can recover field edits.
const sessions = new WeakMap<AuthUser, Store>();

function editorStore(user?: AuthUser | null) {
  const current = user && sessions.get(user);
  if (current) return current;
  const next: Store = { writes: new Map(), drafts: new Map() };
  if (user) sessions.set(user, next);
  return next;
}

export class PendingDraftError extends Error {}

// Browser Back can reopen the editor while a restore is still in flight.
// Use the same per-person queue as autosave and wait before reading again.
export function queuePersonCorrection(user: AuthUser, personId: string, write: Write) {
  const store = editorStore(user);
  const key = 'person/' + personId;
  return enqueue(store, key, async () => {
    if (store.drafts.has(key)) throw new PendingDraftError();
    const leave = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener('beforeunload', leave);
    try { await write(); }
    finally { window.removeEventListener('beforeunload', leave); }
  });
}

// A return to Places may follow an unmount that just flushed a field edit.
// Wait for all of this user's queued writes before taking the new snapshot.
export async function settleEdits(user: AuthUser) {
  const pending = sessions.get(user)?.writes;
  while (pending?.size) await Promise.all(pending.values());
}

function failure(error: unknown): Failure {
  const status = ServerError.is(error) || ServerParseError.is(error) ? error.statusCode :
    error instanceof Response ? error.status : 0;
  const codes = CombinedGraphQLErrors.is(error) ? error.errors.map(e => e.extensions?.code) : [];
  if (status === 401 || codes.includes('UNAUTHENTICATED')) return 'session';
  if (status === 403 || codes.includes('FORBIDDEN')) return 'permission';
  if (status === 400 || codes.includes('BAD_USER_INPUT')) return 'invalid';
  if (status >= 500 || error instanceof TypeError || navigator.onLine === false) return 'connection';
  return 'other';
}

export function saveMessage(reason: Failure, lang: Lang) {
  const fr = lang === 'fr';
  switch (reason) {
    case 'session': return fr ? 'Votre session a expiré.' : 'Your session has expired.';
    case 'permission': return fr ? 'Accès refusé pour cette modification.' : 'You don’t have permission to make this change.';
    case 'invalid': return fr ? 'Vérifiez les valeurs saisies.' : 'Check the values you entered.';
    case 'connection': return fr ? 'Enregistrement non confirmé. Vérifiez la connexion.' : 'Save unconfirmed. Check your connection.';
    default: return fr ? 'Impossible d’enregistrer la modification.' : 'Could not save the change.';
  }
}

export function writeError(error: unknown, lang: Lang) {
  return saveMessage(failure(error), lang);
}

function enqueue(store: Store, key: string, write: Write) {
  const request = (store.writes.get(key) ?? Promise.resolve()).then(write);
  const finish = () => { if (store.writes.get(key) === tail) store.writes.delete(key); };
  const tail = request.then(finish, finish);
  store.writes.set(key, tail);
  return request;
}

// On Back the reader renders before the editor's cleanup has flushed its
// last keystroke. Recheck after cleanup before starting a fresh detail query.
export function useRecordReady(kind: Kind, id: string) {
  const { user } = useAuth();
  const store = useMemo(() => editorStore(user), [user]);
  const key = kind + '/' + id;
  const visit = useMemo(() => ({ store, key }), [store, key]);
  const [ready, setReady] = useState<typeof visit>();
  useLayoutEffect(() => {
    let active = true;
    const check = () => {
      if (!active) return;
      const tail = store.writes.get(key);
      if (tail) void tail.then(check);
      else setReady(visit);
    };
    check();
    return () => { active = false; };
  }, [key, store, visit]);
  return { key, store, waiting: ready !== visit, failed: store.drafts.get(key) };
}

export function useEditorWrites(
  kind: Kind,
  id: string,
  onError: (error?: unknown) => void,
  onDeleted: () => void,
) {
  const { key, store, waiting, failed } = useRecordReady(kind, id);
  const [removing, setRemoving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(0);
  const [saved, setSaved] = useState(false);
  const mounted = useRef(false);
  const deleting = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const pending = useRef<(() => void) | null>(null);
  const changes = useRef(new Map<string, { before: string; value: string }>());

  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = undefined;
    const commit = pending.current;
    pending.current = null;
    changes.current.clear();
    if (mounted.current) setDirty(false);
    if (!deleting.current) commit?.();
  }, []);

  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      // A field removed by browser navigation may never receive blur.
      flush();
    };
  }, [flush]);

  const save = async (write: Write) => {
    if (!deleting.current) await enqueue(store, key, write).catch(onError);
  };

  // Only idempotent field updates are retryable. Never replay a creation,
  // upload, delete or other operation that could complete twice.
  function commitFields(submit: Submit, input: Fields) {
    if (deleting.current) return;
    if (mounted.current) setSaving(n => n + 1);
    void enqueue(store, key, async () => {
      try {
        await submit(input);
        const draft = store.drafts.get(key);
        if (draft) {
          for (const field of Object.keys(input)) delete draft.fields[field];
          if (!Object.keys(draft.fields).length) store.drafts.delete(key);
        }
        if (mounted.current) setSaved(true);
      } catch (error) {
        const fields = { ...store.drafts.get(key)?.fields };
        for (const [name, value] of Object.entries(input)) fields[name] = value ?? '';
        store.drafts.set(key, { fields, reason: failure(error) });
        onError(error);
      } finally {
        if (mounted.current) setSaving(n => n - 1);
      }
    });
  }

  function edit(field: string, before: string, value: string, submit: Submit, delay?: number) {
    if (deleting.current) return;
    const initial = changes.current.get(field)?.before ?? before;
    if (value === initial) changes.current.delete(field);
    else changes.current.set(field, { before: initial, value });
    // Freeze the delta before enqueuing. Later edits belong to the next save.
    const input = Object.fromEntries(
      [...changes.current].map(([name, change]) => [name, change.value || null]),
    );
    pending.current = changes.current.size ? () => commitFields(submit, input) : null;
    setDirty(Boolean(pending.current));
    if (timer.current) clearTimeout(timer.current);
    if (delay && pending.current) timer.current = setTimeout(flush, delay);
  }

  function retry(submit: Submit) {
    if (!failed || pending.current || saving) return;
    const input = Object.fromEntries(Object.entries(failed.fields).map(([name, value]) => [name, value || null]));
    commitFields(submit, input);
  }

  function discard() {
    if (!store.drafts.delete(key)) return;
    setSaved(false);
  }

  function remove(write: Write) {
    if (!mounted.current || deleting.current) return;
    deleting.current = true;
    setRemoving(true);
    flush();
    void enqueue(store, key, write).then(() => {
      store.drafts.delete(key);
      if (mounted.current) onDeleted();
    }).catch(error => {
      deleting.current = false;
      if (mounted.current) setRemoving(false);
      onError(error);
    });
  }

  return {
    waiting, removing, mounted, save, edit, flush, remove, retry, discard,
    draft: failed?.fields, status: { dirty, saving: saving > 0, saved, reason: failed?.reason },
  };
}

export type SaveState = ReturnType<typeof useEditorWrites>['status'];
