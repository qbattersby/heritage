/* Modified 2026-12-28 for the private family browser. AGPL-3.0-only. */
import { useLayoutEffect, useMemo, useRef } from 'react';
import { displayName } from '../../lib/genealogy';
import { useI18n } from '../../lib/i18n';
import { shiftFamily } from './motion';
import type { TreePerson } from './layout';
import type { FamilyIndex } from './directory';
export { year } from './directory';

import { CardFace } from './PersonCard';
export { Portrait } from './PersonCard';

// Anchor connectors to the rendered cards. Wrapped names, larger type and the
// two-column phone layout can all change the rows independently.
function FamilyGroup({ children }: { children: React.ReactNode }) {
  const unit = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = unit.current!;
    const [path, couples, joints] = el.querySelectorAll('path');
    const redraw = () => {
      const { left, top } = el.getBoundingClientRect();
      const row = (selector: string) => Array.from(el.querySelectorAll<HTMLElement>(selector + ' button'), button => {
        const rect = button.getBoundingClientRect();
        return { x: rect.left - left + rect.width / 2, y: rect.top - top,
          bottom: rect.bottom - top, current: button.hasAttribute('aria-current') };
      });
      const above = row('.family-parents');
      const partners = row('.family-partners');
      const children = row('.family-children');
      const focus = partners.find(p => p.current);
      const lines: string[] = [], unions: string[] = [], dots: string[] = [];
      const singleRow = (cards: typeof above) => cards.every(p => p.y === cards[0].y);
      function connect(pair: typeof partners, descendants: typeof children) {
        if (!pair.length || !singleRow(pair)) return;
        const a = pair[0], b = pair[pair.length - 1];
        const x = (a.x + b.x) / 2, y = (a.y + a.bottom) / 2;
        if (pair.length > 1) {
          unions.push(`M${a.x} ${y}H${b.x}`);
          dots.push(`M${x - 4} ${y}a4 4 0 1 0 8 0a4 4 0 1 0 -8 0`);
        }
        if (!descendants.length || !singleRow(descendants)) return;
        // Rounded elbows connect the outside edges. Interior children join
        // the horizontal line directly, including a child below the joint.
        const bus = (a.bottom + descendants[0].y) / 2;
        const first = descendants[0].x, last = descendants[descendants.length - 1].x;
        const r = Math.min(8, Math.max(0, (bus - a.bottom) / 2));
        for (const child of descendants) {
          const dir = Math.sign(child.x - x);
          const start = x > first && x < last ? 0 : Math.min(r, Math.abs(child.x - x) / 2);
          const end = child.x === first || child.x === last ? Math.min(r, Math.abs(child.x - x) / 2) : 0;
          lines.push(`M${x} ${y}V${bus - start}Q${x} ${bus} ${x + dir * start} ${bus}` +
            `H${child.x - dir * end}Q${child.x} ${bus} ${child.x} ${bus + end}V${child.y}`);
        }
      }
      if (focus) connect(above, [focus]);
      connect(partners, children);
      path.setAttribute('d', lines.join(' '));
      couples.setAttribute('d', unions.join(' '));
      joints.setAttribute('d', dots.join(' '));
    };
    redraw();
    const observer = new ResizeObserver(redraw);
    observer.observe(el);
    el.querySelectorAll('button').forEach(button => observer.observe(button));
    return () => observer.disconnect();
  }, [children]);
  return <section className="family-unit" ref={unit}>
    <svg aria-hidden="true" className="family-wires" strokeWidth="1.6" fill="none">
      <path stroke="currentColor" /><path className="couple" /><path className="joint" />
    </svg>
    {children}
  </section>;
}

export function Family({ people, kinship, onSelect, families, focusId, selectedId, scroll }: {
  kinship: Pick<ReadonlyMap<string, string>, 'size' | 'get'>;
  selectedId: string | null;
  scroll: { current: number };
  onSelect(id: string): void;
  people: Map<string, TreePerson>;
  families: FamilyIndex;
  focusId: string;
}) {
  const { lang, t } = useI18n();
  const fr = lang === 'fr';
  const surface = useRef<HTMLDivElement>(null);
  const lastWidth = useRef({ stage: 0, window: 0 });
  useLayoutEffect(() => {
    const el = surface.current!;
    const width = el.clientWidth;
    const animation = lastWidth.current.window === window.innerWidth ?
      shiftFamily(el, (lastWidth.current.stage - width) / 2) : undefined;
    lastWidth.current = { stage: width, window: window.innerWidth };
    return () => animation?.cancel();
  }, [!!selectedId]);
  useLayoutEffect(() => {
    const el = surface.current!;
    el.scrollTop = scroll.current;
  }, [scroll]);
  useLayoutEffect(() => {
    const el = surface.current;
    if (!el || !selectedId) return;
    // Scroll this surface alone. Avoid moving the page to the footer when the
    // preview opens or focus returns from a profile.
    const visible = el.getBoundingClientRect();
    const matches = Array.from(el.querySelectorAll<HTMLElement>('[aria-pressed="true"]'));
    const card = matches.find(node => node.getBoundingClientRect().bottom > visible.top) ?? matches[0];
    if (!card) return;
    const rect = card.getBoundingClientRect();
    if (rect.top < visible.top || rect.bottom > visible.bottom)
      el.scrollTop += rect.top - visible.top - Math.max(8, (visible.height - rect.height) / 2);
  }, [selectedId]);
  const { own, origin, parentIds, siblings } = useMemo(
    () => families.forPerson(focusId), [families, focusId],
  );
  const cards = (ids: string[], kind: string, heading: string, label = false) => (
    <div className={'family-generation family-' + kind}>
      <h2 className={label ? undefined : 'sr-only'}>{heading}</h2>
      <div className="family-cards">
        {ids.map(id => {
          const p = people.get(id);
          if (!p) return null;
          const selected = id === focusId;
          return (
            <button type="button" className="person-card" key={id} aria-current={selected ? 'true' : undefined}
              aria-pressed={selectedId === id} onClick={() => onSelect(id)}>
              <CardFace person={p} relation={kinship.get(id)} />
            </button>
          );
        })}
      </div>
    </div>
  );
  const directParents = own.length > 0 && origin.length === 1 && parentIds.size > 0;
  const groups = own.length ? own : origin;
  return (
    <div className="family-close" ref={surface} onScroll={event => { scroll.current = event.currentTarget.scrollTop; }}>
      {groups.length ? groups.map((u, i) => (
        <FamilyGroup key={u.id}>
          {u.dissolved && <p className="family-former">{fr ? 'Union dissoute' : 'Former union'}</p>}
          {i === 0 && directParents && cards([...parentIds], 'parents', (fr ? 'Parents de ' : 'Parents of ') + displayName(people.get(focusId)), !kinship.size)}
          {u.partnerIds.length > 0 && cards(u.partnerIds, 'partners', u.childIds.length && !own.length ? t('parentsLabel') : t('partnersLabel'), !kinship.size || u.partnerIds.length > 2)}
          {u.childIds.length > 0 && cards(u.childIds, 'children', t('childrenLabel'), !kinship.size || u.childIds.length > 3 || !u.partnerIds.length)}
        </FamilyGroup>
      )) : (
        <section className="family-unit">{cards([focusId], 'partners', t('identityLabel'))}
          <p>{fr ? 'Aucun lien familial enregistré' : 'No immediate relatives recorded'}</p>
        </section>
      )}
      {!!own.length && origin.length > 1 && origin.map(u => u.partnerIds.length > 0 && (
        <section key={u.id} className="family-relatives">
          {cards(u.partnerIds, 'relatives', (fr ? 'Parents de ' : 'Parents of ') + displayName(people.get(focusId)), true)}
        </section>
      ))}
      {siblings.size > 0 && (own.length > 0 || [...siblings].some(id => !origin.some(u => u.childIds.includes(id)))) &&
        <section className="family-relatives">{cards([...siblings], 'relatives', fr ? 'Fratrie' : 'Siblings', true)}</section>}
    </div>
  );
}
