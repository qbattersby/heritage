/* Heirloom Family, 2026-12-27. AGPL-3.0-only. */
import { Fragment, memo, useId, useState, type ReactNode } from 'react';
import { useI18n } from '../../lib/i18n';
import './record-notes.css';

// Imported notes are plain text. Decode one layer of common character
// references as text only, without parsing any record as HTML.
const characters = new Map(Object.entries({
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', hellip: '…', bull: '•', middot: '·',
}));
export function decode(text: string) {
  return text.replace(/&(#(?:[xX][0-9a-fA-F]{1,6}|\d{1,7})|[a-z]{2,8});/g, (all, key: string) => {
    if (key[0] !== '#') return characters.get(key) ?? all;
    const code = Number('0' + key.slice(1));
    return code >= 32 && code <= 0x10ffff && !(code >= 0x7f && code < 0xa0) &&
      !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : all;
  });
}

function linkTarget(token: string) {
  // Keep punctuation and outer brackets in the sentence. URLs may have
  // balanced parentheses of their own, including many archive references.
  let balance = 0;
  for (const c of token) balance += c === '(' ? 1 : c === ')' ? -1 : 0;
  let end = token.length;
  while (end) {
    const c = token[end - 1];
    if (c === ')' && balance < 0) balance++;
    else if (!'.,;:!?]}'.includes(c)) break;
    end--;
  }
  const target = token.slice(0, end);
  if (!target || /[\\\u0000-\u001f\u007f<>"]/.test(target)) return;
  try {
    const url = new URL(target);
    if (['http:', 'https:'].includes(url.protocol) && url.hostname && !url.username && !url.password)
      return target;
  } catch { /* Keep a malformed address readable. */ }
}

// A single exceptionally long word can stall browser line breaking. Keep
// the exact text (including what gets copied) in smaller inline text runs.
function readable(text: string): ReactNode {
  if (text.length < 1024) return text;
  let start = 0;
  const runs: ReactNode[] = [];
  for (const match of text.matchAll(/\S+/g)) {
    if (match[0].length < 1024) continue;
    runs.push(text.slice(start, match.index));
    start = match.index;
    const end = start + match[0].length;
    while (start < end) {
      let cut = Math.min(start + 512, end);
      if (cut < end && /[\ud800-\udbff]/.test(text[cut - 1])) cut--;
      runs.push(<span key={start}>{text.slice(start, cut)}</span>);
      start = cut;
    }
  }
  return start ? <>{runs}{text.slice(start)}</> : text;
}

// Shared with short text fields such as a citation's page reference.
export function RecordText({ text }: { text: string }) {
  const parts: ReactNode[] = [];
  let start = 0;
  for (const match of text.matchAll(/<[^<>\r\n]*>|https?:\/\/[^\s<>"'«»“”‘’]+/gi)) {
    if (match[0].startsWith('<')) continue;
    const i = match.index;
    if (i && !/[\s([{"'«“‘]/.test(text[i - 1])) continue;
    const token = decode(match[0]);
    if (token.endsWith('…')) continue; // An excerpt may stop inside a URL.
    const href = linkTarget(token);
    if (!href) continue;
    parts.push(readable(decode(text.slice(start, i))),
      <a className="record-note-link" key={i} href={href} target="_blank" rel="noopener noreferrer"
        referrerPolicy="no-referrer">{readable(href)}</a>,
      token.slice(href.length));
    start = i + match[0].length;
  }
  return <>{parts}{readable(decode(text.slice(start)))}</>;
}

const heading = /^(?:Notes on the facts|What the research found|Ruled out as a parent|How sure we are that this is the right parent of .+)$/;
const label = /^(?:Also recorded as|Ancestry tags|Web links|Source|But|Date|Place|Ancestry tree had|From the December 2026 review):[ \t]+/;
const bullet = /^[•*-][ \t]+/;

function Lines({ text, fact }: { text: string; fact?: boolean }) {
  return text.split('\n').map((line, i) => {
    const prefix = (fact && !i ? /^[^:\n]{1,90}:[ \t]+/ : label).exec(line)?.[0] ?? '';
    return <Fragment key={i}>{i > 0 && <br />}
      {prefix && <strong className="record-note-label">{decode(prefix)}</strong>}
      <RecordText text={line.slice(prefix.length)} />
    </Fragment>;
  });
}

function Content({ text }: { text: string }) {
  // Research bullets keep their following evidence and source lines together.
  const blocks: (string | string[])[] = [];
  for (const part of text.split(/\n[ \t]*\n+|\n(?=[ \t]*[•*-][ \t]+)/)) {
    const body = part.trim();
    if (!body) continue;
    if (bullet.test(body)) {
      const last = blocks[blocks.length - 1];
      const item = body.replace(bullet, '');
      if (Array.isArray(last)) last.push(item);
      else blocks.push([item]);
    } else blocks.push(body);
  }
  return blocks.map((block, i) => typeof block === 'string'
    ? <p key={i}><Lines text={block} /></p>
    : <ul key={i}>{block.map((item, j) => <li key={j}><Lines text={item} fact /></li>)}</ul>);
}

function excerpt(text: string, compact: boolean) {
  const limit = compact ? 320 : 680;
  const lines = text.slice(0, limit).split('\n');
  const preview = lines.slice(0, compact ? 4 : 8).join('\n');
  if (preview === text) return text;
  let cut = preview.length;
  if (cut === limit && !/\s/.test(text[cut])) {
    const space = Math.max(preview.lastIndexOf(' '), preview.lastIndexOf('\n'));
    if (space > limit / 2) cut = space;
    else if (/[\ud800-\udbff]/.test(text[cut - 1])) cut--;
  }
  return preview.slice(0, cut).trimEnd() + '…';
}

function Section({ title, body, compact }: { title: string; body: string; compact: boolean }) {
  const fr = useI18n().lang === 'fr';
  const [open, setOpen] = useState(false);
  const id = useId();
  const preview = excerpt(body, compact);
  return <div className="record-note-section">
    {/* Keep the control above the text so opening a large note keeps focus in view. */}
    {preview !== body && <button className="record-note-toggle" type="button"
      aria-describedby={title ? id + '-title' : undefined}
      aria-controls={id} aria-expanded={open} onClick={() => setOpen(!open)}>
      {open ? fr ? 'Afficher moins' : 'Show less' : fr ? 'Afficher plus' : 'Show more'}
    </button>}
    {title && <h4 id={id + '-title'}>{decode(title)}</h4>}
    <div className="record-note-body" id={id}><Content text={open ? body : preview} /></div>
  </div>;
}

export const RecordNotes = memo(function RecordNotes({ text, compact = false }: { text: string; compact?: boolean }) {
  if (!text.trim()) return null;
  const sections = [{ title: '', lines: [] as string[] }];
  for (const line of text.split(/\r\n?|\n/)) {
    if (heading.test(line.trim())) sections.push({ title: line.trim(), lines: [] });
    else sections[sections.length - 1].lines.push(line);
  }
  return <div className="record-notes" data-compact={compact || undefined}>
    {sections.map(({ title, lines }, i) => {
      const body = lines.join('\n').trim();
      return (body || title) && <Section key={i} title={title} body={body} compact={compact} />;
    })}
  </div>;
});
