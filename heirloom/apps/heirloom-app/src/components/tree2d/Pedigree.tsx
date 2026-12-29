/* Heirloom Family, 2026-12-28. AGPL-3.0-only. */
import { useId, useState } from 'react';
import { displayInitials, displayName } from '../../lib/genealogy';
import { useI18n } from '../../lib/i18n';
import { AncestorChart, type DiagramProps } from './FanChart';
import { shorten, textUnits, type Ancestor, type AncestorProps } from './ancestry';
import { shortDate } from './PersonCard';

function PedigreePhoto({ id, square }: { id: string; square: { x: number; y: number; width: number; height: number } }) {
  const clip = useId();
  const [failed, setFailed] = useState<string>();
  if (failed === id) return null;
  return <g aria-hidden="true" pointerEvents="none">
    <defs><clipPath id={clip}><rect {...square} rx={8} /></clipPath></defs>
    <image className="pedigree-photo" {...square} clipPath={'url(#' + clip + ')'} preserveAspectRatio="xMidYMid slice"
      href={'/api/media/' + encodeURIComponent(id) + '/file'} onError={() => setFailed(id)} />
  </g>;
}

function cardLabel(entry: Ancestor, width: number, height: number, birth: string, selected: boolean) {
  if (height < 19 || width < 32) return null;
  const person = entry.person;
  const full = displayName(person) || '—';
  const given = person.firstName?.split(',')[0]?.trim() ?? '';
  const family = person.lastName?.trim() ?? '';
  const stacked = width < 150 && width >= 66 && height >= 94;
  const font = stacked ? (width >= 86 ? 14 : 13)
    : Math.max(12, Math.min(height < 42 ? 14 : 16, Math.floor(width / 11), Math.floor(height * .58)));
  const dateFont = Math.max(12, font - 2);
  const canWrap = height >= 2.55 * font && given && family;
  const fullWidth = textUnits(full) * font;
  const nameWidth = canWrap ? Math.max(textUnits(given), textUnits(family)) * font : fullWidth;
  // Decorative details yield to the name before we abbreviate it.
  const room = width - 8;
  const tile = stacked ? Math.floor(Math.min(56, height - (birth ? 68 : 52), width - 16))
    : Math.floor(Math.min(56, height - 16, width * .28, room - nameWidth - 20));
  const size = tile >= (stacked ? 26 : 36) ? tile : 0;
  const dot = !size && height >= 23 && width >= 96 && room - 18 >= nameWidth;
  const inset = stacked ? 8 : size ? size + 20 : dot ? 18 : 8;
  const units = (room - inset) / font;
  const lines = units < 3 ? [displayInitials(person)] :
    canWrap && fullWidth > room - inset ? [given, family] : [full];
  const complete = lines.join(' ') === full && lines.every(line => textUnits(line) <= units);
  const dateWidth = textUnits(birth) * dateFont;
  const leading = font * 1.18;
  const available = height - (stacked ? size + 12 : 0);
  const separate = birth && dateWidth <= room - inset && available >= (lines.length + 1) * leading + 6;
  const inline = birth && !separate && complete && lines.length === 1 &&
    fullWidth + textUnits(' · ') * dateFont + dateWidth <= room - inset;
  const offset = (lines.length - 1 + Number(!!separate)) / 2;
  const textX = stacked ? width / 2 : inset;
  const textY = stacked ? (size + 6) / 2 : 0;
  const square = { x: stacked ? (width - size) / 2 : 9,
    y: stacked ? -(size + 6 + (2 * offset + 1) * leading) / 2 : -size / 2, width: size, height: size };
  const ink = person.id.charCodeAt(person.id.length - 1) % 4;
  // At most the first 15 ancestors and one selected occurrence load images.
  const photo = entry.depth <= 3 || selected ? person.photoMediaId : null;
  const text = <>
    {size > 0 && <rect className="pedigree-matte" data-ink={ink} {...square} rx={8} />}
    {dot && <circle className="ancestor-accent" cx={9} cy={0} r={2.5} />}
    <text fontSize={font} textAnchor={stacked ? 'middle' : 'start'}>
      {size > 0 && <tspan aria-hidden="true" className="pedigree-initials" data-ink={ink} x={square.x + size / 2}
        y={square.y + size / 2} dy=".35em" textAnchor="middle" fontSize={Math.floor(size * .36)}>{displayInitials(person)}</tspan>}
      {lines.map((line, index) =>
        <tspan className="pedigree-name" key={index} x={textX} y={textY + (index - offset) * leading} dy=".35em">
          {shorten(line, units)}
        </tspan>)}
      {separate && <tspan className="pedigree-date" x={textX} y={textY + offset * leading} dy=".35em"
        fontSize={dateFont} fontWeight="480">{birth}</tspan>}
      {inline && <tspan className="pedigree-date" fontSize={dateFont} fontWeight="480">{' · ' + birth}</tspan>}
    </text>
    {size > 0 && photo && <PedigreePhoto id={photo} square={square} />}
  </>;
  return { complete, text };
}

function PedigreeDiagram({ tree, grid, shape, zoom, trace, node }: DiagramProps) {
  const fr = useI18n().lang === 'fr';
  const w = Math.min(shape.maxWidth, shape.width * zoom);
  const h = Math.min(shape.maxHeight, shape.height * zoom);
  const pitch = w / grid.columns;
  const spacing = h / grid.leaves;
  const gap = Math.max(10, Math.min(28, pitch * .135));
  const width = pitch - gap;
  const x = (a: Ancestor) => gap / 2 + a.depth * pitch;
  const y = (a: Ancestor) => (grid.positions.get(a.slot)! + .5) * spacing;
  return <svg width={w} height={h} className="ancestor-pedigree">
    {[...tree.slots.values()].slice(1).map(a => {
      const child = tree.slots.get(Math.floor(a.slot / 2))!;
      const end = x(a);
      const mid = end - gap / 2;
      const direction = Math.sign(y(a) - y(child));
      const bend = Math.min(6, gap / 3, Math.abs(y(a) - y(child)) / 2);
      const path = direction ?
        'M' + (end - gap) + ' ' + y(child) + 'H' + (mid - bend) + 'q' + bend + ' 0 ' + bend + ' ' + direction * bend +
        'V' + (y(a) - direction * bend) + 'q0 ' + direction * bend + ' ' + bend + ' ' + direction * bend + 'H' + end :
        'M' + (end - gap) + ' ' + y(child) + 'H' + end;
      return <path key={a.slot} d={path} className={trace.includes(a.slot) ? 'ancestor-spine active' : 'ancestor-spine'} />;
    })}
    {tree.rows.flatMap(row => row.map((a, index) => {
      // Even a deep overview keeps the first columns legible. Only shrink
      // a card when another card in this generation or the edge requires it.
      const room = Math.min(2 * y(a), 2 * (h - y(a)), index > 0 ? y(a) - y(row[index - 1]) : Infinity,
        row[index + 1] ? y(row[index + 1]) - y(a) : Infinity);
      const height = Math.min(width < 150 ? 132 : 76, room * .91, Math.max(1, room - (room > 55 ? 9 : 4)));
      const birth = shortDate(a.person.birthDate, fr);
      const caption = [displayName(a.person) || '—', birth].filter(Boolean).join(' ');
      const label = cardLabel(a, width, height, birth, a.slot === trace.at(-1));
      // Room depends on the neighbours in this column, not just tree depth.
      // Use the unscaled dimensions because either axis can hit its cap first.
      const readAt = label?.complete ? undefined : Math.max(
        210 * grid.columns / shape.width, 72 * h / (room * shape.height));
      return <g key={a.slot} {...node(a, readAt)} aria-label={caption} transform={'translate(' + x(a) + ' ' + y(a) + ')'}>
        <title>{caption}</title>
        <rect className={'ancestor-shape' + (height < 19 ? ' mini' : '')}
          y={-height / 2} width={width} height={height} rx={Math.min(10, height * .18)} />
        {label?.text}
      </g>;
    }))}
  </svg>;
}

export function Pedigree(props: AncestorProps) {
  return <AncestorChart {...props} horizontal Diagram={PedigreeDiagram} />;
}
