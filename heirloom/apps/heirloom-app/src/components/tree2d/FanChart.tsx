/* Heirloom Family, 2026-12-30. AGPL-3.0-only. */
import {
  useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState,
  type ComponentType, type KeyboardEvent, type PointerEvent, type SVGProps,
} from 'react';
import { displayInitials, displayName } from '../../lib/genealogy';
import { useI18n } from '../../lib/i18n';
import { normalize, year } from './directory';
import { shortDate } from './PersonCard';
import {
  chartGeometry, generationLayout, lineRoots, nextSlot, route, textUnits, traceAncestors,
  type Ancestor, type AncestorProps, type AncestorTree, type ChartGeometry,
} from './ancestry';
import type { TreePerson } from './layout';
import type { EvidenceAccess } from './research';
import './ancestry.css';

type Lens = 'lines' | 'years' | 'portraits' | 'sources';
type Point = { x: number; y: number };
type ZoomAnchor = { point: Point; offset: Point } | { slot: number };
const colors = ['var(--branch-blue)', 'var(--branch-violet)', 'var(--branch-ochre)', 'var(--branch-sage)'];
const neutral = 'var(--muted)';
const personName = (person: TreePerson) => displayName(person) || '—';
const caption = (person: TreePerson, fr: boolean) => [personName(person), shortDate(person.birthDate, fr)].filter(Boolean).join(' ');
const lineColor = ({ depth, slot }: Ancestor) =>
  depth > 1 ? colors[Math.floor(slot / 2 ** (depth - 2)) - 4] : colors[slot === 3 ? 2 : 0];

function colorKey(lens: Lens, tree: AncestorTree, evidence: EvidenceAccess | undefined, fr: boolean) {
  if (lens === 'lines') return lineRoots(tree).map(entry => ({
    entry, color: lineColor(entry), label: personName(entry.person),
  }));
  const labels = {
    years: fr ? ['Avant 1800', '1800–1899', 'Depuis 1900', 'Année inconnue']
      : ['Before 1800', '1800–1899', '1900 onwards', 'Year unknown'],
    portraits: fr ? ['Portrait ajouté', 'Sans portrait'] : ['Has portrait', 'No portrait'],
    sources: fr ? ['Tous cités', 'Certains cités', 'Aucun cité', 'Sans événement']
      : ['All events cited', 'Some cited', 'None cited', 'No events'],
  };
  if (lens === 'sources' && !evidence?.data) return [];
  const tones = lens === 'portraits' ? [colors[3], neutral] : lens === 'years'
    ? [colors[1], colors[0], colors[2], neutral] : [colors[3], colors[1], colors[2], neutral];
  return labels[lens].map((label, i) => ({ entry: undefined, color: tones[i], label }));
}

function classification(entry: Ancestor, lens: Lens, evidence?: EvidenceAccess) {
  if (lens === 'portraits') return entry.person.photoMediaId ? 0 : 1;
  if (lens === 'years') {
    const birth = Number(year(entry.person));
    return !birth ? 3 : birth < 1800 ? 0 : birth < 1900 ? 1 : 2;
  }
  const events = evidence?.data?.people.get(entry.person.id)?.events;
  if (!events) return -1;
  if (!events.length) return 3;
  const cited = events.filter(event => event.citations.length).length;
  return cited === events.length ? 0 : cited ? 1 : 2;
}

function pathLabel(tree: AncestorTree, entry: Ancestor) {
  return route(entry.slot).map(n => personName(tree.slots.get(n)!.person)).join(' › ');
}

function StrokeIcon({ list }: { list?: boolean }) {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true"
    stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d={list ? 'M8 5h13M8 12h13M8 19h13M3 5h.5M3 12h.5M3 19h.5' :
      'M3 7h3m5 0h10M3 17h10m5 0h3M6 7a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0M13 17a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0'} />
  </svg>;
}

export type DiagramProps = {
  tree: AncestorTree;
  grid: ReturnType<typeof generationLayout>;
  shape: ChartGeometry;
  zoom: number;
  trace: number[];
  node: (entry: Ancestor, readAt?: number) => SVGProps<SVGGElement>;
};
type ViewProps = AncestorProps & { horizontal?: boolean; Diagram: ComponentType<DiagramProps> };

export function AncestorChart({
  people, families, focusId, selectedId, onSelect, onFocus, onGeneration, maxGen, fanCameraRef,
  horizontal = false, Diagram, evidence, dialog, setDialog,
}: ViewProps) {
  const fr = useI18n().lang === 'fr';
  const instruction = useId();
  const saved = useRef(fanCameraRef.current?.focusId === focusId ? fanCameraRef.current : null).current;
  const [choices, setChoices] = useState(() => saved?.parentChoice ?? new Map<string, string>());
  const [appearance, setAppearance] = useState<Lens>(() => saved?.lens === 'years' || saved?.lens === 'portraits' ||
    (saved?.lens === 'sources' && evidence) ? saved.lens : 'lines');
  const [cursor, setCursor] = useState(Number(saved?.occurrence));
  const [occurrence, setOccurrence] = useState(Number(saved?.occurrence));
  const tree = useMemo(() => traceAncestors(people, families, focusId, maxGen, choices),
    [people, families, focusId, maxGen, choices]);
  const entries = useMemo(() => [...tree.slots.values()].slice(1), [tree]);
  const chosen = tree.slots.get(occurrence);
  const selected = selectedId && selectedId !== focusId ? (chosen?.person.id === selectedId
    ? chosen : entries.find(a => a.person.id === selectedId)) : undefined;
  const trace = selected ? route(selected.slot) : [];
  const active = tree.slots.get(cursor) ?? selected ?? entries[0];
  const key = colorKey(appearance, tree, evidence, fr);
  const lineCaption = (a: Ancestor) => {
    const name = personName(a.person);
    if (a.depth < 2 || !key.some(other => other.entry !== a && other.label === name)) return name;
    const parent = tree.slots.get(Math.floor(a.slot / 2))!;
    return name + ' · ' + personName(parent.person).split(' ')[0];
  };
  const category = (a: Ancestor) => appearance === 'lines' ? undefined : key[classification(a, appearance, evidence)];
  const color = (a: Ancestor) => appearance === 'lines' ? lineColor(a) : category(a)?.color ?? neutral;
  const sources = appearance === 'sources';
  useEffect(() => {
    if (sources && evidence && !evidence.data && !evidence.loading && !evidence.error) evidence.load();
  }, [sources, evidence]);
  const labels = {
    lines: fr ? 'Lignées' : 'Family lines', years: fr ? 'Années de naissance' : 'Birth years',
    portraits: 'Portraits', sources: fr ? 'Sources citées' : 'Citations',
  };
  const listLabel = fr ? 'Liste des ancêtres' : 'Ancestor list';
  const optionsLabel = fr ? 'Options du graphique' : 'Chart options';
  const generations = fr ? 'Générations' : 'Generations';
  const hint = fr
    ? 'Parcourez les générations avec les flèches. Entrée pour centrer, Espace pour un aperçu.'
    : 'Use arrow keys to move through generations, Enter to center and Space to preview.';
  const parentLabel = fr ? 'Groupes parentaux' : 'Parent groups';
  const alternate = tree.groups.size > 0;

  const frame = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(saved?.size ?? { w: 0, h: 0 });
  const [scale, setScale] = useState(saved?.zoom || undefined);
  const grid = useMemo(() => generationLayout(tree), [tree]);
  const shape = chartGeometry(size, grid, horizontal);
  const zoom = Math.max(1, Math.min(shape.maximum, scale ?? shape.start));
  const centre = useRef(saved?.zoom ? saved.centre : undefined);
  const anchor = useRef<ZoomAnchor | null>(null);
  const slotNode = (n: number) => frame.current?.querySelector<SVGGElement>('[data-slot="' + n + '"]');
  const focusSlot = (n: number) => {
    const el = slotNode(n);
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };
  function choose(entry: Ancestor) {
    // Each layout knows when the full label fits. The occurrence matters for
    // ancestors who appear in two branches of the same chart.
    const readAt = Number(slotNode(entry.slot)?.dataset.readAt);
    if (readAt > zoom) magnify(readAt, { slot: entry.slot });
    setOccurrence(entry.slot);
    setCursor(entry.slot);
    if (entry.person.id !== selectedId) onSelect(entry.person.id);
    else if (dialog) setDialog(null);
  }
  const pendingReveal = useRef<number | null>(null);
  function reveal(entry: Ancestor) {
    pendingReveal.current = entry.slot;
    choose(entry);
  }

  useLayoutEffect(() => {
    const el = frame.current;
    if (!el) return;
    const resize = () => {
      const w = el.clientWidth, h = el.clientHeight;
      setSize(old => old.w === w && old.h === h ? old : { w, h });
    };
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    resize();
    return () => observer.disconnect();
  }, []);
  function remember() {
    const el = frame.current;
    if (!el?.scrollWidth || !el.scrollHeight) return;
    centre.current = {
      x: (el.scrollLeft + el.clientWidth / 2) / el.scrollWidth,
      y: (el.scrollTop + el.clientHeight / 2) / el.scrollHeight,
    };
    if (fanCameraRef.current) fanCameraRef.current = { ...fanCameraRef.current, centre: centre.current };
  }
  useLayoutEffect(() => {
    if (!size.w || !size.h) return;
    const el = frame.current!;
    // A phone's action bar can wrap when navigation commits a selection
    // after the initial zoom. Anchor the label in the resulting frame,
    // before a proportional scroll can clip the last pedigree row.
    if (selected && (el.clientWidth !== size.w || el.clientHeight !== size.h)) {
      anchor.current = { slot: selected.slot };
      setSize({ w: el.clientWidth, h: el.clientHeight });
      return;
    }
    const target = anchor.current;
    if (target && 'slot' in target) {
      const group = slotNode(target.slot);
      // The text can rotate or wrap as a wedge grows. Use its final position,
      // even when the two axes of a pedigree stop growing at different sizes.
      const item = group?.querySelector('text') ?? group;
      if (item) {
        const area = el.getBoundingClientRect();
        const label = item.getBoundingClientRect();
        el.scrollBy(label.left + label.width / 2 - area.left - el.clientWidth / 2,
          label.top + label.height / 2 - area.top - el.clientHeight / 2);
      }
    } else {
      const point = target?.point ?? centre.current ?? shape.centre;
      const offset = target?.offset ?? { x: el.clientWidth / 2, y: el.clientHeight / 2 };
      el.scrollLeft = point.x * el.scrollWidth - offset.x;
      el.scrollTop = point.y * el.scrollHeight - offset.y;
    }
    anchor.current = null;
    remember();
  }, [zoom, size, maxGen, shape.width, shape.height, selected?.slot]);
  // The modal can keep the chart inert past the next animation frame.
  // Wait for navigation to close it and commit the selected occurrence.
  useLayoutEffect(() => {
    if (dialog || !selected || pendingReveal.current !== selected.slot) return;
    pendingReveal.current = null;
    focusSlot(selected.slot);
  });
  useLayoutEffect(() => {
    if (!size.w || !size.h) return;
    fanCameraRef.current = { focusId, zoom, size, parentChoice: choices, lens: appearance,
      occurrence: selected && String(selected.slot), selected: selected?.person.id,
      centre: centre.current ?? shape.centre };
  }, [fanCameraRef, focusId, zoom, choices, appearance, selected, size]);
  function fit() {
    anchor.current = null;
    centre.current = { x: .5, y: .5 };
    setScale(1);
    frame.current?.scrollTo(0, 0);
  }
  function magnify(value: number, origin?: ZoomAnchor) {
    const target = Math.max(1, Math.min(shape.maximum, value));
    if (zoom === target) return;
    anchor.current = origin ?? (selected ? { slot: selected.slot } : null);
    setScale(target);
  }

  // Like Tree, the wheel acts at the pointer, even with someone selected.
  // Measure the SVG itself because a fitted Fan has margins inside the frame.
  const wheelZoom = useEffectEvent((amount: number, x: number, y: number) => {
    const el = frame.current;
    const svg = el?.querySelector('svg')?.getBoundingClientRect();
    if (!el || !svg?.width || !svg.height) return;
    const rect = el.getBoundingClientRect();
    magnify(zoom * Math.exp(amount), {
      point: { x: (x - svg.left) / svg.width, y: (y - svg.top) / svg.height },
      offset: { x: x - rect.left, y: y - rect.top },
    });
  });
  useLayoutEffect(() => {
    const el = frame.current;
    if (!el || !entries.length) return;
    let pending = 0, amount = 0, x = 0, y = 0;
    const wheel = (event: WheelEvent) => {
      if (!event.deltaY || event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
      event.preventDefault();
      const delta = event.deltaY * (event.deltaMode === 0 ? 1 : 32);
      amount += Math.max(-.45, Math.min(.45, -delta * (event.ctrlKey ? .01 : .002)));
      x = event.clientX;
      y = event.clientY;
      if (!pending) pending = requestAnimationFrame(() => {
        wheelZoom(amount, x, y);
        pending = amount = 0;
      });
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', wheel);
      cancelAnimationFrame(pending);
    };
  }, [entries.length]);

  // Scroll native content for pan. A pinch anchors the point that started
  // between both fingers, regardless of where it ends in the viewport.
  const pointers = useRef(new Map<number, Point>());
  const gesture = useRef<{ start: Point; origin: Point; scale: number; distance: number } | null>(null);
  const moved = useRef(false);
  function fingers() {
    const [a, b] = pointers.current.values();
    return b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.hypot(a.x - b.x, a.y - b.y) }
      : { ...a, distance: 0 };
  }
  function startGesture(el: HTMLElement) {
    if (!pointers.current.size) { gesture.current = null; return; }
    const start = fingers();
    gesture.current = { start, origin: { x: el.scrollLeft, y: el.scrollTop }, scale: zoom, distance: start.distance };
    if (start.distance) {
      moved.current = true;
      const rect = el.querySelector('svg')?.getBoundingClientRect() ?? el.getBoundingClientRect();
      gesture.current.origin = { x: (start.x - rect.x) / rect.width, y: (start.y - rect.y) / rect.height };
    }
  }
  function moveGesture(event: PointerEvent<HTMLDivElement>) {
    const { currentTarget: el, pointerId } = event;
    const previous = gesture.current;
    if (!previous || !pointers.current.has(pointerId)) return;
    pointers.current.set(pointerId, { x: event.clientX, y: event.clientY });
    const now = fingers();
    const dx = now.x - previous.start.x, dy = now.y - previous.start.y;
    if (!moved.current && Math.hypot(dx, dy) < 5) return;
    moved.current = true;
    if (!el.hasPointerCapture(pointerId)) el.setPointerCapture(pointerId);
    if (!previous.distance) { el.scrollTo(previous.origin.x - dx, previous.origin.y - dy); return; }
    const rect = el.getBoundingClientRect();
    magnify(previous.scale * now.distance / previous.distance,
      { point: previous.origin, offset: { x: now.x - rect.x, y: now.y - rect.y } });
  }
  function endGesture(event: PointerEvent<HTMLDivElement>) {
    if (pointers.current.delete(event.pointerId)) startGesture(event.currentTarget);
  }

  function activate(entry: Ancestor, preview: boolean) {
    // A shape without a readable label must reveal its name before a visit.
    if (preview || !entry.depth || slotNode(entry.slot)?.hasAttribute('data-read-at')) choose(entry);
    else onFocus(entry.person.id);
  }

  function keyDown(event: KeyboardEvent<SVGGElement>, entry: Ancestor) {
    const next = nextSlot(tree, entry, event.key, horizontal);
    if (next != null) {
      setCursor(next);
      focusSlot(next);
    } else if (event.key === 'Enter' || event.key === ' ') {
      if (!event.repeat) activate(entry, event.key === ' ' || event.shiftKey);
    } else if (event.key === '+' || event.key === '=') magnify(zoom * 1.5);
    else if (event.key === '-') magnify(zoom / 1.5);
    else if (event.key === '0') fit();
    else if (event.key === 'Escape' && selected) onSelect(null);
    else return;
    event.preventDefault();
  }
  function node(entry: Ancestor, readAt?: number): SVGProps<SVGGElement> {
    const { person, slot, depth } = entry;
    const enlarge = depth && readAt && readAt > zoom && zoom < shape.maximum ? readAt : undefined;
    const detail = [generations + ' · ' + depth, category(entry)?.label,
      enlarge && (fr ? 'Sélectionner pour agrandir' : 'Select to zoom in'),
      tree.counts.get(person.id)! > 1 && pathLabel(tree, entry)].filter(Boolean).join(' · ');
    return {
      ...{ 'data-slot': slot, 'data-read-at': enlarge }, role: 'button', tabIndex: active?.slot === slot ? 0 : -1,
      className: 'ancestor-node' + (!depth ? ' ancestor-root' : trace.includes(slot) ? ' ancestor-route' : ''),
      'aria-label': caption(person, fr), 'aria-description': detail,
      'aria-current': depth ? undefined : true, 'aria-pressed': selected?.slot === slot, style: { color: depth ? color(entry) : colors[0] },
      onFocus: () => setCursor(slot),
      onClick: event => { if (!event.detail || !moved.current) activate(entry, event.shiftKey); },
      onKeyDown: event => keyDown(event, entry),
    };
  }

  return <div className="family-ancestry" data-mode={horizontal ? 'pedigree' : 'fan'} data-lens={appearance}>
    <div className="ancestor-workspace">
      <div className="ancestor-toolbar">
        <label className="fan-controls" title={generations}>
          <span>{generations}</span>
          <select aria-label={generations} value={maxGen} onChange={event => {
            setScale(undefined);
            centre.current = undefined;
            onGeneration(Number(event.target.value));
          }}>
            {[2, 3, 4, 5, 6, 7, 8].map(n => <option key={n}>{n}</option>)}
          </select>
        </label>
        <button className="ancestor-options" aria-haspopup="dialog" aria-label={optionsLabel} aria-description={alternate ? parentLabel : undefined} title={optionsLabel}
          onClick={() => setDialog('options')}>
          <StrokeIcon />
          {alternate ? <span className="ancestor-parent-label">{parentLabel}</span> :
            <span className="ancestor-option-label">{labels[appearance]}</span>}
          {alternate && <span className="ancestor-parent-short">Parents</span>}
          {(tree.cycle || tree.extra) && !alternate && <><i aria-hidden="true" />
            <span className="ancestor-choices">{fr ? 'À vérifier' : 'Review links'}</span></>}
        </button>
        <button className="ancestor-list" aria-haspopup="dialog" aria-label={listLabel} title={listLabel}
          disabled={!entries.length} onClick={() => setDialog('list')}>
          <StrokeIcon list /><span>{listLabel}</span><span className="ancestor-short-list">{fr ? 'Liste' : 'List'}</span>
        </button>
        <div className="ancestor-zoom">
          <button disabled={zoom <= 1} aria-label={fr ? 'Réduire' : 'Zoom out'} onClick={() => magnify(zoom / 1.5)}>−</button>
          <button disabled={zoom >= shape.maximum} aria-label={fr ? 'Agrandir' : 'Zoom in'} onClick={() => magnify(zoom * 1.5)}>+</button>
          <button onClick={fit}>{fr ? 'Ajuster' : 'Fit'}</button>
        </div>
      </div>
      <div ref={frame} className="fan-viewport" data-zoom={zoom > 1} role="group"
        aria-label={fr ? 'Ascendance' : 'Ancestors'} aria-describedby={instruction}
        onScroll={remember}
        onPointerDown={event => {
          if (event.button !== 0 || pointers.current.size >= 2) return;
          if (!pointers.current.size) moved.current = false;
          pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
          startGesture(event.currentTarget);
        }}
        onPointerMove={moveGesture} onPointerUp={endGesture} onPointerCancel={endGesture}
        onLostPointerCapture={event => {
          // Touch starts implicitly captured by the wedge. Ignore its loss
          // when the scrolling frame takes over the existing gesture.
          if (event.currentTarget === event.target) endGesture(event);
        }} onPointerLeave={event => {
          if (!event.currentTarget.hasPointerCapture(event.pointerId)) endGesture(event);
        }}>
        <span id={instruction} className="sr-only">{hint}</span>
        {size.w > 0 && size.h > 0 && (entries.length
          ? <div className="ancestor-paper" style={{ width: Math.min(shape.width * zoom, shape.maxWidth), height: Math.min(shape.height * zoom, shape.maxHeight) }}>
            <Diagram tree={tree} grid={grid} shape={shape} zoom={zoom} trace={trace} node={node} />
          </div>
          : <div className="ancestor-empty" tabIndex={-1}><strong>{tree.cycle ? (fr ? 'Boucle dans les liens familiaux' : 'Circular parent link') :
            (fr ? 'Aucun parent enregistré' : 'No parents recorded')}</strong>
            <span>{fr ? 'Choisissez une autre personne pour voir sa lignée.' : 'Choose another person to explore their ancestors.'}</span></div>)}
      </div>
      {entries.length > 0 && <div className="ancestor-footer" data-multiple={key.length > 2}>
        {sources && !evidence?.data ? <div className="ancestor-reading" role="status">
          {evidence?.error ? <>{fr ? 'Citations indisponibles' : 'Citations unavailable'}
            <button onClick={evidence.load}>{fr ? 'Réessayer' : 'Retry'}</button></>
            : (fr ? 'Lecture des citations…' : 'Loading citations…')}
        </div> : selected ? <div className="fan-preview" aria-live="polite">
          <div className="ancestor-path" key={selected.slot} dir="rtl"><bdi dir="auto">
            <span className="ancestor-steps" dir="rtl"><bdi dir="auto">{trace.slice(0, -1).map((n, index) =>
              <span key={n}>{index > 0 && <i aria-hidden="true"> › </i>}{personName(tree.slots.get(n)!.person)}</span>)}</bdi></span>
            <i aria-hidden="true"> › </i><strong>{caption(selected.person, fr)}</strong>
          </bdi></div>
          {category(selected) && <small>{category(selected)?.label}</small>}
        </div> : selectedId && selectedId !== focusId ?
          <div className="fan-preview" role="status">
            {fr ? 'Cette personne ne figure pas dans cette ascendance. Choisissez Centrer pour voir sa lignée.' :
              'This person is outside the displayed branches. Choose Center to see their ancestors.'}
          </div> :
          <div className="ancestor-key" role="group" aria-label={labels[appearance]}>
            {key.map(({ color, label, entry }, i) => entry
              ? <button key={i} style={{ color }} aria-label={(fr ? 'Lignée de ' : 'Line of ') + lineCaption(entry)}
                title={pathLabel(tree, entry)} onClick={() => reveal(entry)}><i /><span>{lineCaption(entry)}</span></button>
              : <div key={i} style={{ color }}><i /><span>{label}</span></div>)}
          </div>}
      </div>}
    </div>
    {dialog && <ChartDialog list={dialog === 'list'} title={dialog === 'list' ? listLabel : optionsLabel}
      close={() => setDialog(null)} fr={fr} tree={tree} color={color} entries={entries}
      select={reveal}
      detail={entry => category(entry)?.label}>
      {alternate && <>
        <h3>{parentLabel}</h3>
        <p>{fr ? 'Choisissez les parents à afficher. Ce choix ne modifie pas les liens enregistrés.' :
          'Choose which parents to show on the chart. This leaves the recorded relationships unchanged.'}</p>
      </>}
      {Array.from(tree.groups, ([p, groups]) =>
        <label className="fan-branch" key={p.id}>{fr ? 'Parents de ' : 'Parents of '}{personName(p)}
          <select value={choices.get(p.id) ?? groups[0].id} onChange={event => {
            const next = new Map(choices).set(p.id, event.target.value);
            setChoices(next);
            if (selected && traceAncestors(people, families, focusId, maxGen, next).slots.get(selected.slot)?.person.id !== selected.person.id)
              onSelect(null);
          }}>
            {groups.map(group => <option key={group.id} value={group.id}>
              {group.partnerIds.map(id => displayName(people.get(id)) || '—').join(' + ')}
            </option>)}
          </select>
        </label>)}
      <fieldset className="ancestor-lenses">
        <legend>{fr ? 'Couleurs' : 'Colour by'}</legend>
        {(Object.keys(labels) as Lens[]).filter(lens => lens !== 'sources' || evidence).map(lens =>
          <label key={lens}><input type="radio" name="appearance" value={lens} checked={appearance === lens}
            onChange={() => setAppearance(lens)} />{labels[lens]}</label>)}
      </fieldset>
      {tree.extra && <p>{fr ? 'Deux parents par branche. La vue Famille affiche tous les parents.' :
        'Two parents are shown per branch. Family shows all recorded parents.'}</p>}
      {tree.cycle && <p>{fr ? 'Une boucle dans les liens familiaux interrompt une branche.' :
        'A branch stops where a family link creates a loop.'}</p>}
      {appearance === 'years' && <p>{fr ? 'La première année de naissance indiquée est utilisée. Les dates peuvent être approximatives.' :
        'Uses the first year in the birth date. Some dates are approximate.'}</p>}
      {sources && <p>{fr ? 'Seuls les événements de la personne sont comptés. Une citation ne garantit pas un fait.' :
        'Counts use personal events only. A citation does not confirm a fact.'}</p>}
      <p>{hint}</p>
    </ChartDialog>}
  </div>;
}

function ChartDialog({ list, title, fr, close, children, tree, entries, color, select, detail }: {
  list: boolean;
  title: string;
  fr: boolean;
  close(): void;
  children: React.ReactNode;
  tree: AncestorTree;
  entries: Ancestor[];
  color(entry: Ancestor): string;
  select(entry: Ancestor): void;
  detail(entry: Ancestor): string | undefined;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(40);
  const terms = normalize(search.trim()).split(/\s+/);
  const filtered = list ? entries.filter(a => terms.every(term => normalize(caption(a.person, fr)).includes(term))) : [];
  const find = fr ? 'Nom ou année de naissance' : 'Name or birth year';
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    el.querySelector('input[type=search]')?.scrollIntoView({ block: 'nearest' });
    el.querySelector<HTMLInputElement>('input[type=search]')?.focus();
    return () => el.close();
  }, []);
  return <dialog className={'ancestor-dialog' + (list ? ' fan-directory' : '')} ref={dialog}
    aria-label={title} onCancel={close} onClick={event => { if (event.target === dialog.current) close(); }}>
    <div>
      <header><h2>{title}</h2><button onClick={close}>{fr ? 'Terminé' : 'Done'}</button></header>
      {list ? <>
        <input type="search" autoComplete="off" spellCheck={false} placeholder={find} aria-label={find}
          value={search} onChange={event => { setSearch(event.target.value); setLimit(40); }} />
        <div className="ancestor-matches">
          {!filtered.length && <p role="status">{fr ? 'Aucun résultat' : 'No matches'}</p>}
          {filtered.slice(0, limit).map((a, index) => <div key={a.slot}>
            {a.depth !== filtered[index - 1]?.depth && <h3>{fr ? 'Génération' : 'Generation'} {a.depth}</h3>}
            <button onClick={() => select(a)} style={{ color: color(a) }}>
              <i /><span><b>{caption(a.person, fr)}</b>
                <small>{[a.depth > 1 && 'Via ' +
                  route(a.slot).slice(1, -1).map(n => personName(tree.slots.get(n)!.person)).join(' › '), detail(a)].filter(Boolean).join(' · ')}</small>
              </span>
            </button>
          </div>)}
          {filtered.length > limit && <button onClick={() => setLimit(limit + 40)}>
            {fr ? 'Afficher plus' : 'Show more'}
          </button>}
        </div>
      </> : <div className="ancestor-settings">{children}</div>}
    </div>
  </dialog>;
}

// Text sizes and the upright orientation are computed at the displayed zoom.
// A label graduates from initials to a name and year as room becomes available.
function fanLabel(person: TreePerson, birth: string, radius: number, thickness: number, angle: number) {
  const inner = radius - thickness / 2;
  const arc = 2 * (inner + thickness * .24) * Math.sin(Math.min(angle, Math.PI) / 2);
  const tangential = arc > thickness * .88;
  const width = tangential ? arc : thickness;
  const height = tangential ? thickness : arc;
  if (height < 16 || width < 18) return null;
  const font = Math.max(12, Math.min(17, Math.floor(Math.min(width * .3, height * .32))));
  const name = personName(person);
  const given = person.firstName?.split(',')[0]?.trim() ?? '';
  const family = person.lastName?.trim() ?? '';
  // A ring segment is curved. Bound the corners of the whole text block
  // against both circles and both separating radii as the scale changes.
  const space = (n: number) => {
    const half = font * .615 * n;
    const outer = radius + thickness / 2 - 2;
    const slope = Math.tan(angle / 2);
    if (tangential) {
      if (radius - half < inner + 2) return 0;
      return 2 * Math.min(Math.sqrt(Math.max(0, outer ** 2 - (radius + half) ** 2)), (radius - half) * slope - 2);
    }
    return 2 * Math.min(radius - inner - 2, radius - (half + 2) / slope,
      Math.sqrt(Math.max(0, outer ** 2 - half ** 2)) - radius);
  };
  const candidates = [[name]];
  if (given && family) candidates.push([given, family], [given + ' ' + family[0] + '.']);
  candidates.push([displayInitials(person)]);
  for (const lines of candidates) {
    const length = Math.max(...lines.map(textUnits)) * font;
    if (length > space(lines.length)) continue;
    const withYear = !!birth && Math.max(length, textUnits(birth) * font) <= space(lines.length + 1);
    return { lines, full: lines.join(' ') === name, withYear, birth, font, tangential };
  }
  return null;
}

// An inscribed circle at the centre of a sector stays inside both arcs and
// both radial edges. Check each line separately so faces stay upright and a
// long name always takes priority over its photograph.
function portraitLabel(person: TreePerson, birth: string, diameter: number) {
  if (!person.photoMediaId || diameter < 88) return;
  const name = personName(person);
  const first = person.firstName?.split(',')[0]?.trim();
  const last = person.lastName?.trim();
  const choices = [[name]];
  if (first && last && name === first + ' ' + last) choices.push([first, last]);
  for (const lines of choices) {
    for (const font of [18, 16, 14]) {
      const leading = font * 1.18;
      const date = birth ? 16 : 0;
      const height = leading * lines.length + date + 6;
      const size = Math.floor(Math.min(78, diameter * .46, diameter - height - 8));
      if (size < 32) continue;
      const top = -(height + size) / 2;
      const firstLine = top + size + 6 + leading / 2;
      const fits = (y: number, length: number, h: number) =>
        Math.hypot(length, 2 * Math.abs(y) + h) < diameter;
      if (!lines.every((line, n) => fits(firstLine + n * leading, textUnits(line) * font, leading))) continue;
      if (birth && !fits(-top - date / 2, textUnits(birth) * 13, date)) continue;
      return { photo: person.photoMediaId, lines, size, top, font, firstLine, leading, dateY: -top - date / 2 };
    }
  }
}

function FanDiagram({ tree, shape, zoom, node, trace }: DiagramProps) {
  const [failed, setFailed] = useState<string>();
  const [unavailable, setUnavailable] = useState(() => new Set<string>());
  const clip = useId();
  const fr = useI18n().lang === 'fr';
  const focus = tree.slots.get(1)!.person;
  const photo = focus.photoMediaId;
  const r = shape.radius * zoom;
  const cx = shape.width * zoom / 2;
  const cy = r + 9 * zoom;
  const centre = Math.min(r * .24, 56 * zoom);
  const thickness = (r - centre) / (tree.rows.length - 1);
  const start = Math.PI - shape.extra;
  const spread = Math.PI + 2 * shape.extra;
  const clearance = r * Math.sin(shape.extra) + 9 * zoom;
  const avatar = Math.max(1, Math.min(centre * .84, (centre + clearance - 4) / 2, 50 * zoom));
  const avatarY = cy - Math.max(0, avatar + 2 - clearance);
  const arc = (radius: number, angle: number) => [cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)];
  const outlines = new Map<number, string>();
  let cursorPath: string | undefined;
  return <svg width={shape.width * zoom} height={shape.height * zoom} className="ancestor-fan">
    {tree.rows.slice(1).map((_, index) => {
      const depth = index + 1;
      const inner = centre + index * thickness;
      const outer = inner + thickness;
      const mid = inner + thickness / 2;
      const count = 2 ** depth;
      const angle = spread / count;
      // Make room for a name along the longer axis and two lines across
      // the shorter one. All segments in this generation share the scale.
      const arcWidth = 2 * (inner + thickness * .24) * Math.sin(angle / 2);
      const readAt = zoom * Math.max(168 / Math.max(thickness, arcWidth), 48 / Math.min(thickness, arcWidth));
      return Array.from({ length: count }, (_, i) => {
        const slot = count + i;
        const entry = tree.slots.get(slot);
        const a = start + i * angle, b = a + angle;
        const middle = a + angle / 2;
        const [x, y] = arc(mid, middle);
        const path = 'M' + arc(inner, a) + ' A' + inner + ' ' + inner + ' 0 0 1 ' + arc(inner, b) +
          ' L' + arc(outer, b) + ' A' + outer + ' ' + outer + ' 0 0 0 ' + arc(outer, a) + 'Z';
        if (!entry) return <path key={slot} aria-hidden="true" d={path} className="ancestor-unknown" />;
        if (trace.includes(slot)) outlines.set(slot, path);
        const birth = shortDate(entry.person.birthDate, fr);
        const diameter = Math.min(thickness, 2 * mid * Math.sin(angle / 2)) - 10;
        const portrait = depth <= 3 && !unavailable.has(entry.person.photoMediaId ?? '')
          ? portraitLabel(entry.person, birth, diameter) : undefined;
        const label = portrait ? null : fanLabel(entry.person, birth, mid, thickness, angle);
        let rotation = middle * 180 / Math.PI + (label?.tangential ? 90 : 0);
        rotation = (rotation + 90) % 180 - 90;
        const rim = outer - 4;
        const inset = 3 / rim;
        const controls = node(entry, portrait || label?.full ? undefined : readAt);
        if (controls.tabIndex === 0) cursorPath = path;
        return <g key={slot} {...controls}>
          <title>{caption(entry.person, fr)}</title>
          <path d={path} className="ancestor-shape"
            style={{ '--tone': Math.max(10, 26 - (depth - 1) * 3) + '%' } as React.CSSProperties} />
          {depth === tree.rows.length - 1 && rim * angle > 52 && thickness > 64 &&
            <path className="fan-rim" d={'M' + arc(rim, a + inset) + ' A' + rim + ' ' + rim + ' 0 0 1 ' + arc(rim, b - inset)} />}
          {portrait && <g transform={'translate(' + x + ' ' + y + ')'} className="fan-portrait">
            <defs><clipPath id={clip + '-' + slot}>
              <circle cy={portrait.top + portrait.size / 2} r={portrait.size / 2} />
            </clipPath></defs>
            <circle cy={portrait.top + portrait.size / 2} r={portrait.size / 2 + 2.5} fill="var(--panel)" />
            <image href={'/api/media/' + encodeURIComponent(portrait.photo) + '/file'}
              onError={() => setUnavailable(ids => new Set(ids).add(portrait.photo))}
              x={-portrait.size / 2} y={portrait.top} width={portrait.size} height={portrait.size}
              clipPath={'url(#' + clip + '-' + slot + ')'} preserveAspectRatio="xMidYMid slice" />
            <text textAnchor="middle" fontSize={portrait.font}>
              {portrait.lines.map((line, n) => <tspan key={n} x="0" dy=".35em"
                y={portrait.firstLine + n * portrait.leading}>{line}</tspan>)}
              {birth && <tspan x="0" y={portrait.dateY} dy=".35em" fontSize="13" fontWeight="470">{birth}</tspan>}
            </text>
          </g>}
          {/* WebKit does not inherit the central baseline on positioned tspans. */}
          {label && <text transform={'translate(' + x + ' ' + y + ') rotate(' + rotation + ')'}
            textAnchor="middle" fontSize={label.font}>
            {label.lines.map((line, n) => <tspan key={n} x="0" dy=".35em"
              y={(n - (label.lines.length - 1 + Number(!!label.withYear)) / 2) * 1.22 * label.font}>{line}</tspan>)}
            {label.withYear && <tspan x="0" y={label.lines.length / 2 * label.font * 1.22}
              dy=".35em" fontSize={Math.max(12, label.font - 2)} fontWeight="470">{label.birth}</tspan>}
          </text>}
        </g>;
      });
    })}
    {/* Outlines go last so the adjoining sectors cannot paint over an edge. */}
    <g className="fan-outline" aria-hidden="true" pointerEvents="none">
      {[...outlines].map(([slot, d]) => <path key={slot} d={d} />)}
    </g>
    {cursorPath && <g className="fan-cursor" aria-hidden="true" pointerEvents="none">
      <path d={cursorPath} />
      <path d={cursorPath} />
    </g>}
    <g className="ancestor-focus"><g {...node(tree.slots.get(1)!)}>
      <title>{caption(focus, fr)}</title>
      <circle className="ancestor-shape" cx={cx} cy={avatarY} r={avatar} />
      {photo && failed !== photo ? <>
        <clipPath id={clip}><circle cx={cx} cy={avatarY} r={avatar - 1} /></clipPath>
        <image href={'/api/media/' + encodeURIComponent(photo) + '/file'} onError={() => setFailed(photo)}
          x={cx - avatar} y={avatarY - avatar} width={avatar * 2} height={avatar * 2}
          clipPath={'url(#' + clip + ')'} preserveAspectRatio="xMidYMid slice" />
      </> :
        <text x={cx} y={avatarY} textAnchor="middle" dominantBaseline="central"
          fontSize={Math.min(22, avatar * .8)}>{displayInitials(focus)}</text>}
    </g></g>
  </svg>;
}

export function FanChart(props: AncestorProps) {
  return <AncestorChart {...props} Diagram={FanDiagram} />;
}
