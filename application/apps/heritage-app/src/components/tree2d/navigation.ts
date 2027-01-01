/* Modified 2026-12-30 for the private family browser. AGPL-3.0-only. */
import { useLayoutEffect, useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth, type AuthUser } from '../../lib/auth';
import type { LibraryVisit } from './Library';
import type { TaskVisit } from './ResearchTasks';
import type { ReviewVisit } from './TreeReview';
import type { TimelineVisit } from './timeline/Timeline';
import type { PlaceCamera } from './places/Places';

type Panel =
  | { kind: 'person' | 'union'; id: string; eventId?: string }
  | { kind: 'editPerson' | 'editUnion'; id: string }
  | { kind: 'connect'; id: string; from?: string }
  | { kind: 'add' | 'members' | 'sources' }
  | null;
type Camera = { x: number; y: number; scale: number } | null;
export type FanCamera = {
  focusId: string;
  zoom: number;
  size?: { w: number; h: number };
  centre: { x: number; y: number };
  selected?: string;
  parentChoice: Map<string, string>;
  occurrence?: string;
  lens?: string;
  scroll?: { x: number; y: number };
};
export type View = 'family' | 'tree' | 'fan' | 'pedigree' | 'places';
// A gallery is one visit. Paging replaces the current photo in this private
// tab's history, so one Back always returns to the same open profile.
export type Popup = 'find' | 'search' | 'more' | 'guide' | 'hints' | 'personHints' | 'revisions' | { research: TaskVisit } | 'pick' | 'pickTarget' | 'list' | 'options' | 'about' | 'filters' | { photo: string } | { timeline: TimelineVisit } | { review: ReviewVisit } | { library: LibraryVisit } | null;
type Stop = {
  id: string; camera: Camera; fan: FanCamera | null; pedigree: FanCamera | null;
  places: PlaceCamera | null; forPerson?: string; family: number; fanGen: number;
};
type Place = {
  treeId: string;
  view: View;
  focus: string | null;
  selected: string | null;
  trail: Stop[];
  jump: number;
  cameraRef: { current: Camera };
  familyScroll: { current: number };
  fanCameraRef: { current: FanCamera | null };
  pedigreeRef: { current: FanCamera | null };
  placesRef: { current: PlaceCamera | null };
  forPerson?: string;
  panel: Panel;
  popup: Popup;
  fanGen: number;
  previous?: string;
};

// Browser history only gets an opaque token. Everything else lasts at most
// this signed-in tab. A restored token never grants access to any data.
const sessions = new WeakMap<AuthUser, Map<string, Place>>();
const viewed = new WeakMap<AuthUser, Map<string, string[]>>();
let request = 0;

export const isTimeline = (popup?: Popup): popup is { timeline: TimelineVisit } =>
  !!popup && typeof popup === 'object' && 'timeline' in popup;

export const isReview = (popup?: Popup): popup is { review: ReviewVisit } =>
  !!popup && typeof popup === 'object' && 'review' in popup;
export const isResearch = (popup?: Popup): popup is { research: TaskVisit } =>
  !!popup && typeof popup === 'object' && 'research' in popup;
export const isLibrary = (popup?: Popup): popup is { library: LibraryVisit } =>
  !!popup && typeof popup === 'object' && 'library' in popup;
const isList = (popup?: Popup) => isLibrary(popup) || isReview(popup) || isTimeline(popup) || isResearch(popup);

function remember(cache: Map<string, Place>, key: string, place: Place) {
  cache.delete(key);
  cache.set(key, place);
  if (cache.size > 120) cache.delete(cache.keys().next().value!);
}

export function useTreeNavigation(treeId: string) {
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const cache = useMemo(() => (user && sessions.get(user)) ?? new Map<string, Place>(), [user]);
  const recents = useMemo(() => (user && viewed.get(user)) ?? new Map<string, string[]>(), [user]);
  const key: string = location.state?.treeBookmark ?? location.key;
  const place = useMemo<Place>(() => {
    const saved = cache.get(key);
    if (saved?.treeId === treeId) return saved;
    return {
      treeId, view: 'family', focus: null, selected: null, trail: [], jump: 0,
      cameraRef: { current: null }, fanCameraRef: { current: null },
      pedigreeRef: { current: null }, placesRef: { current: null }, familyScroll: { current: 0 },
      panel: null, popup: null, fanGen: window.innerWidth < 650 ? 2 : 4,
    };
  }, [cache, treeId, key]);
  // Each visit has a separate lifetime, even when Forward reopens a previous
  // bookmark. An older form's pending save must never navigate the new visit.
  const visit = useMemo(() => ({ active: false }), [cache, key, treeId]);
  const isActive = () => visit.active;
  useLayoutEffect(() => {
    if (user) { sessions.set(user, cache); viewed.set(user, recents); }
    remember(cache, key, place);
    visit.active = true;
    const leave = () => { visit.active = false; };
    window.addEventListener('popstate', leave);
    return () => {
      leave();
      window.removeEventListener('popstate', leave);
    };
  }, [cache, key, place, user, visit, recents]);

  function track(id: string) {
    const entries = recents.get(treeId) ?? [];
    if (id === entries[0]) return;
    recents.set(treeId, [id, ...entries.filter(pid => pid !== id).slice(0, 9)]);
  }
  function retreat(steps: number) {
    visit.active = false;
    void navigate(-steps);
  }

  function move(change: Partial<Place>, replace = false) {
    if (!isActive()) return;
    visit.active = false;
    // Opening a dialog adds one history stop. Choosing its action replaces
    // that stop, so Back returns to the tree instead of an empty search.
    // Tasks, the timeline and review link to records. Keep the exact list position when
    // visiting a result so returning doesn't require starting over.
    // A comparison is a separate stop between the findings and either profile.
    const comparing = isReview(place.popup) && isReview(change.popup) && change.popup.review.pair;
    replace = replace || (!!place.popup && !comparing && !(change.panel && isList(place.popup)));
    const token = crypto.randomUUID();
    remember(cache, token, { ...place, popup: null, ...change, previous: replace ? place.previous : key });
    void navigate(location.pathname, { replace, state: { treeBookmark: token } });
  }

  function setPopup(popup: Popup) {
    if (!isActive() || place.popup === popup) return;
    if (!popup && place.previous) return retreat(1);
    // The viewer owns the current slide. Save it for Forward under the
    // existing token. Holding an arrow key must not write browser history
    // for every frame or evict the underlying profile from this tab.
    if (popup && typeof popup === 'object' && 'photo' in popup && place.popup && typeof place.popup === 'object' && 'photo' in place.popup) {
      remember(cache, key, { ...place, popup });
      return;
    }
    move({ popup });
  }

  function setPanel(panel: Panel) {
    if (!isActive()) return;
    if (panel) {
      const open = isList(place.popup) ? null : place.panel;
      if (open?.kind === panel.kind && (!('id' in panel) || ('id' in open && open.id === panel.id &&
          (!('eventId' in panel) || ('eventId' in open && open.eventId === panel.eventId))))) return;
      if (panel.kind === 'person') track(panel.id);
      move({ panel });
    } else if (place.panel) {
      let previous = place.previous;
      for (let steps = 1; previous; steps++) {
        const before = cache.get(previous);
        if (!before || before.cameraRef !== place.cameraRef) break;
        if (!before.panel) return retreat(steps);
        previous = before.previous;
      }
      move({ panel: null }, true);
    }
  }

  function select(selected: string | null) {
    if (selected === place.selected || !isActive()) return;
    // Repeated keyboard movement or another preview never fills browser
    // history with each interim person. Back dismisses the preview in one go.
    const before = place.previous ? cache.get(place.previous) : null;
    if (place.popup === 'options' && !selected) {
      // Changing a parent group can hide the previous preview, while the
      // parent controls must stay open and the new branch must survive Back.
      if (before && place.previous) remember(cache, place.previous, { ...before, selected });
      return move({ selected, popup: 'options' });
    }
    // View places links one preview to a person filter. Clear just that
    // link, never an independent scope or a different selected partner.
    // Preserve the user's explicit display filters when clearing this person.
    const saved = place.placesRef.current;
    if (!selected && place.forPerson === place.selected && (!saved || saved.profileScope)) {
      const current = saved && {
        ...saved, profileScope: false, filters: { ...saved.filters, scope: 'all' },
        open: null, cluster: null, position: null, unplaced: false, top: 0,
        returnTo: saved.returnTo === 'filters' ? 'filters' : undefined,
      };
      return move({ selected, panel: null, forPerson: undefined, placesRef: { current },
        jump: place.view === 'places' ? ++request : place.jump }, true);
    }
    if (!selected && before && !before.selected && before.cameraRef === place.cameraRef && !before.panel)
      return retreat(1);
    move({ selected, panel: null }, !!place.selected);
  }

  function setConnection(from: string | undefined, id: string) {
    if (!isActive() || place.panel?.kind !== 'connect') return;
    const panel = { ...place.panel, from, id };
    const base = place.previous && cache.get(place.previous);
    if ((place.popup === 'pick' || place.popup === 'pickTarget') && place.previous && base) {
      remember(cache, place.previous, { ...base, panel });
      return retreat(1);
    }
    move({ panel }, true);
  }

  function setView(view: View, forPerson?: string) {
    if (view === place.view && !forPerson) return setPanel(null);
    const active = place.view === 'fan' ? place.fanCameraRef.current :
      place.view === 'pedigree' ? place.pedigreeRef.current : null;
    const inherit = (saved: FanCamera | null) => active ? {
      ...(saved ?? { focusId: active.focusId, zoom: 0, centre: { x: .5, y: .5 } }),
      parentChoice: active.parentChoice, occurrence: active.occurrence, selected: active.selected,
    } : saved;
    move({
      view, panel: null, jump: ++request,
      cameraRef: { current: place.cameraRef.current }, familyScroll: { current: place.familyScroll.current },
      fanCameraRef: { current: inherit(place.fanCameraRef.current) },
      pedigreeRef: { current: inherit(place.pedigreeRef.current) },
      placesRef: { current: forPerson ? null : place.placesRef.current },
      forPerson: forPerson ?? place.forPerson,
      selected: forPerson ?? place.selected,
    });
  }

  // Drilling into a place is a visit. Panning, typing and changing
  // filters stay local to that visit and do not fill browser history.
  function setPlaceDrill(next: PlaceCamera, back = false) {
    if (!isActive() || place.view !== 'places') return;
    if (back) {
      let key = place.previous;
      for (let steps = 1; key; steps++) {
        const before = cache.get(key);
        if (!before || before.view !== 'places' || before.treeId !== treeId ||
            before.focus !== place.focus || before.forPerson !== place.forPerson) break;
        const saved = before.placesRef.current;
        if (saved && !before.panel && !before.popup && saved.cluster === next.cluster && saved.open === next.open &&
            saved.filters === next.filters && saved.search === next.search && saved.regional === next.regional) {
          before.placesRef.current = { ...saved, list: next.list };
          return retreat(steps);
        }
        key = before.previous;
      }
    }
    move({ placesRef: { current: next }, cameraRef: { current: place.cameraRef.current }, jump: ++request }, back);
  }

  function visitPerson(current: string | undefined, id: string, back?: Stop[]) {
    if (!isActive()) return;
    if (current === id && place.panel && !place.selected && place.view === 'family') return setPanel(null);
    if (current) track(current);
    track(id);
    if (current && current !== place.focus) remember(cache, key, { ...place, focus: current });
    const before = place.previous ? cache.get(place.previous) : null;
    if (back && before && !before.panel && !before.selected && before.focus === id && before.view === place.view)
      return retreat(1);
    const stop = back?.at(-1);
    // Keep chart settings and seed the first render with the measured frame.
    // Pan, zoom and occurrence belong to the old root and return with Back.
    const chart = (saved: FanCamera | null) => !stop && saved ? {
      focusId: id, parentChoice: saved.parentChoice, lens: saved.lens, size: saved.size,
      zoom: 0, centre: { x: .5, y: .5 },
    } : null;
    const trail = back ? back.slice(0, -1) : current && current !== id
      ? [...place.trail.slice(-99), {
          id: current, camera: place.cameraRef.current, family: place.familyScroll.current,
          fan: place.fanCameraRef.current, pedigree: place.pedigreeRef.current,
          places: place.placesRef.current, forPerson: place.forPerson, fanGen: place.fanGen,
        }]
      : place.trail;
    move({
      trail, focus: id, selected: null, jump: ++request, panel: null,
      cameraRef: { current: stop?.camera ?? null }, familyScroll: { current: stop?.family ?? 0 },
      fanCameraRef: { current: stop?.fan ?? chart(place.fanCameraRef.current) },
      pedigreeRef: { current: stop?.pedigree ?? chart(place.pedigreeRef.current) },
      placesRef: { current: stop?.places ?? null }, forPerson: stop?.forPerson ?? (place.view === 'places' && !stop ? id : undefined),
      fanGen: stop?.fanGen ?? place.fanGen,
    }, !!back || current === id || place.panel?.kind === 'add' ||
      (!!place.selected && !place.panel && before?.cameraRef === place.cameraRef));
  }

  // Do not resurrect an editor, reader or preview for a removed record.
  function deleted() {
    const target = place.panel;
    if (target?.kind !== 'editPerson' && target?.kind !== 'editUnion') return;
    const person = target.kind === 'editPerson';
    for (const [token, item] of cache) {
      if (item.treeId !== treeId) continue;
      const p = item.panel;
      const clear = p && 'id' in p && p.id === target.id &&
        person === (p.kind === 'person' || p.kind === 'editPerson' || p.kind === 'connect');
      const selected = person && item.selected === target.id ? null : item.selected;
      if (clear || selected !== item.selected)
        cache.set(token, { ...item, selected, panel: clear ? null : item.panel });
    }
    if (person) recents.set(treeId, recents.get(treeId)?.filter(pid => pid !== target.id) ?? []);
    setPanel(null);
  }

  // Following a relative opens another profile without losing the first.
  // Offer the in-app return only for adjacent entries in this signed-in tree.
  const preceding = place.previous ? cache.get(place.previous) : undefined;
  const priorProfile = place.panel?.kind === 'person' && preceding?.panel?.kind === 'person' &&
    preceding.treeId === treeId && preceding.panel.id !== place.panel.id ?
    { id: preceding.panel.id, back: () => { if (isActive()) retreat(1); } } : null;

  // A photo opened from the editor adds one more stop above it.
  const origin = place.popup && preceding?.previous ? cache.get(preceding.previous) : preceding;
  const editingProfile = place.panel?.kind === 'editPerson' && origin?.treeId === treeId &&
    origin.panel?.kind === 'person' && origin.panel.id === place.panel.id ? origin.panel : null;

  return {
    ...place, key, priorProfile, editingProfile,
    closePanel: () => {
      if (!isActive()) return;
      if (editingProfile && !place.popup) retreat(1);
      else setPanel(null);
    },
    previousLibrary: isLibrary(preceding?.popup) ? () => { if (isActive()) retreat(1); } : null,
    previousTasks: isResearch(preceding?.popup) ? () => { if (isActive()) retreat(1); } : null,
    previousReview: isReview(preceding?.popup) ? () => { if (isActive()) retreat(1); } : null,
    previousTimeline: isTimeline(preceding?.popup) ? () => { if (isActive()) retreat(1); } : null,
    visitPerson, setView, select, setPanel, setPopup, setConnection, setPlaceDrill, deleted, isActive,
    recent: recents.get(treeId) ?? [],
    setFanGen: (fanGen: number) => {
      const chart = place.view === 'fan' ? place.fanCameraRef.current : place.pedigreeRef.current;
      const hidden = Number(chart?.occurrence) >= 2 ** (fanGen + 1);
      move({ fanGen, selected: hidden ? null : place.selected }, true);
    },
  };
}
