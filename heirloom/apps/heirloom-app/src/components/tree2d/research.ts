/* Heirloom Family, 2026-12-28. AGPL-3.0-only. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../../lib/auth';
import { settleEdits } from '../tree-edit/editorWrites';

export type ResearchEvent = {
  id: string;
  type: string;
  place: string | null;
  dateValue: string | null;
  citations: { id: string }[];
};
type Facts = { id: string; events: ResearchEvent[] };
type PersonFacts = Facts & { birthName: string | null; nickname: string | null };
export type ResearchData = { people: Map<string, PersonFacts>; unions: Map<string, Facts> };
export type EvidenceAccess = { data?: ResearchData; loading: boolean; error: boolean; load: () => void };

// This projection is also a valid query on the unmodified upstream schema.
// Send it verbatim. Apollo normalization of this many events would hold a
// second copy of every record and make an unrelated editor update expensive.
export const TREE_RESEARCH = `query TreeResearch($id: ID!) {
  tree(id: $id) {
    id
    persons { id birthName nickname events { id type dateValue place citations { id } } }
    unions { id events { id type dateValue place citations { id } } }
  }
}`;

export async function readResearch(id: string, signal: AbortSignal): Promise<ResearchData> {
  const response = await fetch('/graphql', {
    method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
    headers: { 'Content-Type': 'application/json' }, signal,
    body: JSON.stringify({ operationName: 'TreeResearch', query: TREE_RESEARCH, variables: { id } }),
  });
  if (!response.ok) throw Error('Research unavailable');
  const json = await response.json();
  const tree = json?.data?.tree;
  if (json?.errors?.length || tree?.id !== id || !Array.isArray(tree.persons) || !Array.isArray(tree.unions))
    throw Error('Incomplete research data');
  return {
    people: new Map(tree.persons.map((person: PersonFacts) => [person.id, person])),
    unions: new Map(tree.unions.map((union: Facts) => [union.id, union])),
  };
}

// This hook lives in the tree's keyed, authenticated page. No event or person
// data is persisted in storage, bookmarks or URLs, or reused after re-entry.
export function useResearch(id: string, allowed: boolean, editing: boolean) {
  const { user } = useAuth();
  const task = useRef<AbortController | null>(null);
  const [state, setState] = useState<Omit<EvidenceAccess, 'load'>>({ loading: false, error: false });
  const reset = useCallback(() => {
    task.current?.abort();
    task.current = null;
    setState({ loading: false, error: false });
  }, []);
  useEffect(() => {
    if (!allowed || editing) reset();
    return () => { task.current?.abort(); task.current = null; };
  }, [allowed, editing, id, reset]);
  const load = useCallback(() => {
    if (!user || !allowed || editing || task.current || state.data) return;
    const controller = new AbortController();
    task.current = controller;
    setState({ loading: true, error: false });
    void settleEdits(user).then(() => readResearch(id, controller.signal)).then(data => {
      if (task.current !== controller) return;
      task.current = null;
      setState({ data, loading: false, error: false });
    }, () => {
      if (task.current !== controller) return;
      task.current = null;
      setState({ loading: false, error: true });
    });
  }, [id, user, allowed, editing, state.data]);
  return { evidence: allowed ? { ...state, load } : undefined, reset };
}
