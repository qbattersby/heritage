/* Heirloom Family, 2026-12-28. AGPL-3.0-only. */
import { useEffect, useMemo, useState } from 'react';
import { displayName, enumLabel } from '../../../lib/genealogy';
import type { Lang } from '../../../lib/i18n';
import type { FamilyIndex } from '../directory';
import type { TreePerson, TreeUnion } from '../layout';
import type { ResearchData, ResearchEvent } from '../research';
import type { Basemap, Geography, Match, PlaceResolution, Region } from './geography';
import namesURL from './gazetteer.bin?url';

// The gateway disables the HTTP cache. Keep only this fixed, compressed
// public file for the life of the page, independent of any family or query.
let gazetteer: Promise<ArrayBuffer> | undefined;
async function readNames() {
  const url = new URL(namesURL, window.location.href);
  if (url.origin !== window.location.origin) throw Error('Invalid place index');
  const response = await fetch(url, { mode: 'same-origin', redirect: 'error', signal: AbortSignal.timeout(25000) });
  if (!response.ok) throw Error('Place index unavailable');
  return response.arrayBuffer();
}
function publicNames() {
  if (gazetteer) return gazetteer;
  const request = readNames();
  gazetteer = request;
  void request.catch(() => { if (gazetteer === request) gazetteer = undefined; });
  return request;
}

type Atlas = { basemap?: Basemap; resolutions: Map<string, PlaceResolution> };
type Task = {
  labels: Set<string>;
  map: boolean;
  readers: number;
  result: Promise<Atlas | null>;
  stop(): void;
};

// Bind the cache to the immutable, authenticated read. A new tree, edit or
// session supplies a new key. No names are written to storage, URLs or logs.
const atlases = new WeakMap<object, Atlas>();
const tasks = new WeakMap<object, Task>();

function lookup(data: object, places: string[], map: boolean): Task {
  const cached = atlases.get(data);
  const missing = places.filter(name => !cached?.resolutions.has(name));
  const draw = map && !cached?.basemap;
  let stop: () => void;
  const result = new Promise<Atlas | null>(resolve => {
    let worker: Worker | undefined;
    let active = true;
    const timer = window.setTimeout(() => finish(null), 30000);
    function finish(response: Partial<Geography> | null) {
      if (!active) return;
      active = false;
      clearTimeout(timer);
      worker?.terminate();
      const replies = response?.resolutions;
      if (!response || replies?.length !== missing.length || (draw && !response.basemap)) {
        resolve(null);
        return;
      }
      // Finder may have loaded personal events first. Merge any other
      // completed reads under this same key without losing shared events.
      const current = atlases.get(data);
      const resolutions = new Map(current?.resolutions);
      missing.forEach((name, i) => resolutions.set(name, replies[i]));
      const atlas = { resolutions, basemap: response.basemap ?? current?.basemap };
      atlases.set(data, atlas);
      resolve(atlas);
    }
    stop = () => finish(null);
    const asset = missing.length ? publicNames() : undefined;
    void Promise.resolve(asset).then(bytes => {
      if (!active) return;
      worker = new Worker(new URL('./places.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (event: MessageEvent<Partial<Geography> | 'invalid-names' | null>) => {
        if (event.data !== 'invalid-names') return finish(event.data);
        if (active && gazetteer === asset) gazetteer = undefined;
        finish(null);
      };
      worker.onerror = event => { event.preventDefault(); finish(null); };
      worker.onmessageerror = () => finish(null);
      // Cloning keeps these public bytes available to the next short-lived worker.
      worker.postMessage({ places: missing, draw, bytes });
    }).catch(() => finish(null));
  });
  const task = { labels: new Set(places), map, readers: 0, result, stop: stop! };
  tasks.set(data, task);
  void result.then(() => { if (tasks.get(data) === task) tasks.delete(data); });
  return task;
}

// Profiles and Finder only need names. Fetch the map drawing on demand,
// share simultaneous requests and stop work when its last reader leaves.
export function useAtlas(data?: object, places?: string[], map = false) {
  const [state, setState] = useState<{ data: object; atlas: Atlas | null }>();
  const atlas = useMemo(() => {
    if (!data || !places?.length) return;
    const known = atlases.get(data);
    if (known && (!map || known.basemap) && places.every(name => known.resolutions.has(name))) return known;
    return state?.data === data && state.atlas === null ? null : undefined;
  }, [data, places, map, state]);
  useEffect(() => {
    if (!data || !places?.length || atlas !== undefined) return;
    const pending = tasks.get(data);
    const task = pending && (!map || pending.map) && places.every(name => pending.labels.has(name))
      ? pending : lookup(data, places, map);
    let active = true;
    task.readers++;
    void task.result.then(value => { if (active) setState({ data, atlas: value }); });
    return () => {
      active = false;
      if (--task.readers === 0) {
        if (tasks.get(data) === task) tasks.delete(data);
        task.stop();
      }
    };
  }, [data, places, map, atlas]);
  return { atlas, retryMap: () => setState(undefined) };
}

export type Filters = {
  scope: string;
  type: string;
  start: string;
  end: string;
  evidence: 'all' | 'cited' | 'uncited';
  includeAll: boolean;
};
export const defaults: Filters = {
  scope: 'all', type: '', start: '', end: '', evidence: 'all', includeAll: true,
};
export type Entry = {
  event: ResearchEvent;
  people: string[];
  union?: string;
  place: string;
  private: boolean;
  years: number[];
  search: string;
};
export type Group = {
  id: string;
  place: string;
  match: Match | null;
  level?: Region['level'];
  kind?: PlaceResolution['kind'];
  entries: Entry[];
};
// Folding punctuation is for search only. It can never establish an identity.
export const words = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/[.’']/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export function indexEvents(data: ResearchData, people: Map<string, TreePerson>, unions: TreeUnion[], lang: Lang) {
  const entries: Entry[] = [];
  const types = new Set<string>();
  const visibleTypes = new Set<string>();
  const places = new Set<string>();
  const historical = new Set<string>();
  // The optional historical filter treats uncertain dates conservatively. A missing death does not establish
  // living status. Only allow an exact birth year over 120 years ago as a fallback.
  const cutoff = new Date().getUTCFullYear() - 120;
  for (const person of people.values()) {
    const birth = person.birthDate?.trim().match(
      /^(?:(?:\d{1,2}\s+)?(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)\s+)?([12]\d{3})$/i,
    );
    if (person.deceased || (birth && Number(birth[1]) < cutoff))
      historical.add(person.id);
  }
  function add(events: ResearchEvent[], ids: string[], union?: string) {
    const names = ids.map(id => displayName(people.get(id))).join(' ');
    const shield = !ids.length || !ids.every(id => historical.has(id));
    for (const event of events) {
      const place = event.place?.trim();
      if (!place) continue;
      types.add(event.type);
      if (!shield) visibleTypes.add(event.type);
      places.add(place);
      entries.push({
        event, people: ids, union, place, private: shield,
        years: (event.dateValue?.match(/\b\d{4}\b/g) ?? []).map(Number),
        search: words([names, place, enumLabel('eventType', event.type, lang)].join(' ')),
      });
    }
  }
  for (const person of data.people.values()) if (people.has(person.id)) add(person.events, [person.id]);
  for (const group of unions) {
    const facts = data.unions.get(group.id);
    if (facts) add(facts.events, group.partnerIds, group.id);
  }
  entries.sort((a, b) => (a.years[0] ?? Infinity) - (b.years[0] ?? Infinity));
  const allTypes = [...types].sort((a, b) => enumLabel('eventType', a, lang).localeCompare(enumLabel('eventType', b, lang)));
  return { entries, allTypes, types: allTypes.filter(type => visibleTypes.has(type)), places: [...places] };
}

export function branch(scope: string, anchor: string, families: FamilyIndex, unions: TreeUnion[]) {
  if (scope === 'all') return null;
  if (scope === 'person') return new Set([anchor]);
  const origin = scope.startsWith('line:') ? scope.slice(5) : anchor;
  const ids = new Set([origin]);
  if (scope === 'descendants') {
    const children = new Map<string, TreeUnion[]>();
    for (const union of unions) for (const parent of union.partnerIds) {
      const list = children.get(parent) ?? [];
      list.push(union);
      children.set(parent, list);
    }
    const seen = new Set<string>();
    for (const id of ids) for (const union of children.get(id) ?? []) {
      if (seen.has(union.id)) continue;
      seen.add(union.id);
      for (const child of union.childIds) ids.add(child);
    }
  } else {
    for (const id of ids) for (const union of families.parentGroups(id)) for (const parent of union.partnerIds) ids.add(parent);
  }
  if (!scope.startsWith('line:')) ids.delete(anchor);
  return ids;
}

export function groupEvents(entries: Entry[], ids: Set<string> | null, filters: Filters, search: string,
  resolutions: ReadonlyMap<string, PlaceResolution> | undefined, regional: boolean) {
  const tokens = words(search).split(/\s+/).filter(Boolean);
  const located = new Map<string, Group>();
  const aliases = new Map<string, string>();
  let hasPlaces = false, privateInScope = false, count = 0;
  for (const item of entries) {
    if (ids && !item.people.some(id => ids.has(id))) continue;
    // Explain the scope without revealing whether a private event matched
    // a particular name, place, year or other search criterion.
    hasPlaces = true;
    if (!filters.includeAll && item.private) { privateInScope = true; continue; }
    const { event, years, place } = item;
    if (filters.type && filters.type !== event.type) continue;
    if (filters.evidence === 'cited' && !event.citations.length) continue;
    if (filters.evidence === 'uncited' && event.citations.length) continue;
    // Preserve the original date text in the list. A range is included if
    // it overlaps the selected years. Unknown dates are excluded only then.
    if (filters.start && (!years.length || Math.max(...years) < Number(filters.start))) continue;
    if (filters.end && (!years.length || Math.min(...years) > Number(filters.end))) continue;
    const resolution = resolutions?.get(place);
    const area = regional ? resolution?.region : null;
    if (tokens.length) {
      // A town query reaches all its variants. A street, county or person's
      // name must match this particular event, never a hidden neighbour.
      let alias = aliases.get(place);
      if (alias === undefined) {
        alias = words([resolution?.label, area?.label].join(' '));
        aliases.set(place, alias);
      }
      if (!tokens.every(token => item.search.includes(token) || alias.includes(token))) continue;
    }
    // A point can be shared by distinct places. Only a verified identity
    // merges labels. A failed lookup leaves the exact original available.
    const match = regional ? area ?? null : resolution?.match ?? null;
    const id = area ? area.level + ':' + area.label + ':' + area.x + ',' + area.y
      : !regional && (resolution?.match || resolution?.kind === 'area') ? resolution.id : 'place:' + place;
    const group: Group = located.get(id) ?? {
      id, place: (regional ? area?.label : resolution?.label) ?? place,
      level: area?.level ?? (match?.area || resolution?.kind === 'area'
        ? resolution?.basis === 'country' ? 'country' : 'region' : undefined),
      match, kind: match && !match.area ? 'locality' : resolution?.kind, entries: [],
    };
    group.entries.push(item);
    located.set(id, group);
    count++;
  }
  const all = [...located.values()].sort((a, b) => b.entries.length - a.entries.length || a.place.localeCompare(b.place));
  return { count, hasPlaces, privateInScope, groups: located, all, mapped: all.filter(g => g.match), unplaced: all.filter(g => !g.match) };
}
