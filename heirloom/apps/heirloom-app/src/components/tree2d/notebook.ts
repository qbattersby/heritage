/* Heritage research files. AGPL-3.0-only. */
import { link, parseDirectory, type Resource } from './discovery';

export const states = ['todo', 'checked', 'found', 'unclear'] as const;
export type Entry = {
  person: string; event?: string; context?: string; title: string; url: string; status: typeof states[number]; note: string;
};
export type Lead = {
  status?: 'lead' | 'confirmed'; title: string; url: string; detail: string; question: string; credit: string; surnames: string[];
};
export type Book = {
  directory?: unknown; resources?: Resource[]; leads: Lead[]; entries: Entry[];
};
export const maxBytes = 8 * 1024 * 1024;

function string(value: unknown, max = 500): string {
  if (typeof value !== 'string' || value.length > max || /[\u0000\u202a-\u202e\u2066-\u2069]/u.test(value)) throw Error();
  return value;
}

function secureURL(value: unknown) {
  const url = link(value);
  if (!url) throw Error();
  return url;
}

// Treat imported notes as text. Reject an invalid book in full before changing this tab.
export function readBook(input: unknown, tree: string, current: Book, people: ReadonlyMap<string, unknown>): Book {
  if (!input || typeof input !== 'object') throw Error();
  if (!('format' in input)) {
    const resources = parseDirectory(input);
    if (!resources.length) throw Error();
    return { ...current, resources, directory: input };
  }
  const file = input as Record<string, unknown>;
  if (file.format !== 'heritage-research-book/v1' || (file.tree != null && file.tree !== tree) ||
    !Array.isArray(file.leads) || file.leads.length > 1000 || !Array.isArray(file.entries) ||
    file.entries.length > 5000 || (file.entries.length && file.tree !== tree)) throw Error();
  const leads: Lead[] = file.leads.map(row => {
    if (!Array.isArray(row.surnames) || row.surnames.length > 50) throw Error();
    return { status: row.status === 'confirmed' ? 'confirmed' : 'lead',
      title: string(row.title), url: secureURL(row.url), question: string(row.question, 1000),
      detail: string(row.detail, 5000), credit: string(row.credit, 2000),
      surnames: row.surnames.map((s: unknown) => string(s, 128)) };
  });
  const entries: Entry[] = file.entries.map(row => {
    if (!people.has(row.person) || !states.includes(row.status)) throw Error();
    return { person: string(row.person), event: row.event ? string(row.event) : undefined,
      context: row.context ? string(row.context, 1000) : undefined, title: string(row.title), url: secureURL(row.url),
      note: string(row.note, 3000), status: row.status };
  });
  const resources = file.directory ? parseDirectory(file.directory) : undefined;
  if (resources && !resources.length) throw Error();
  // A new research packet may be brought into a working book without losing its log.
  return { directory: file.directory, resources, leads, entries: file.tree == null ? current.entries : entries };
}

function serialize(book: Book, tree: string) {
  const { directory, leads, entries } = book;
  return new Blob([JSON.stringify({ format: 'heritage-research-book/v1', tree, directory, leads, entries })],
    { type: 'application/json' });
}

// Keep every successful edit round-trippable, including a directory plus a large log.
export function validate(book: Book, tree: string) {
  if (book.entries.length > 5000 || serialize(book, tree).size > maxBytes) throw Error();
  for (const entry of book.entries) {
    string(entry.note, 3000);
    string(entry.person);
    string(entry.title);
    if (entry.context) string(entry.context, 1000);
    if (entry.event) string(entry.event);
    secureURL(entry.url);
  }
}

export function saveBook(book: Book, tree: string) {
  const url = URL.createObjectURL(serialize(book, tree));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'heritage-research.json';
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
