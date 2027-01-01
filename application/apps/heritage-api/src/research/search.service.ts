// Heritage full-record evidence-aware search. AGPL-3.0-only.
import { BadRequestException, Injectable } from '@nestjs/common';
import { TreeAccessService } from '../auth/tree-access.service';
import { ClaimReviewState, EventType } from '../generated/prisma/enums';
import type { UserModel } from '../generated/prisma/models';
import { PrismaService } from '../prisma/prisma.service';

export type SearchKind =
  | 'person'
  | 'event'
  | 'source'
  | 'citation'
  | 'claim'
  | 'task'
  | 'transcription'
  | 'searchLog';

export interface SearchHit {
  kind: SearchKind;
  id: string;
  title: string;
  subtitle?: string;
  snippet: string;
  personId?: string;
  unionId?: string;
  eventId?: string;
  sourceId?: string;
  mediaId?: string;
  meta?: Record<string, string | number | boolean | null>;
}

export interface SearchResponse {
  query: string;
  canContribute: boolean;
  total: number;
  counts: Partial<Record<SearchKind, number>>;
  results: SearchHit[];
}

const PUBLIC_KINDS: SearchKind[] = ['person', 'event', 'source', 'citation', 'claim'];
const EDITOR_KINDS: SearchKind[] = ['task', 'transcription', 'searchLog'];
const ALL_KINDS = new Set<string>([...PUBLIC_KINDS, ...EDITOR_KINDS]);
const ALL_EVENT_TYPES = Object.values(EventType);
const UNSAFE_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u202a-\u202e\u2066-\u2069]/u;

function escapeLike(value: string) {
  return value.replace(/[\\%_]/g, '\\$&');
}

function tokenize(raw: string): string[] {
  const words = raw.trim().split(/\s+/u).filter(Boolean);
  if (words.length > 8) words.push(words.splice(7).join(' '));
  return words;
}

function makeSnippet(texts: (string | null | undefined)[], words: string[], max = 180): string {
  const lowerWords = words.map(w => w.toLowerCase());
  for (const raw of texts) {
    if (!raw) continue;
    const clean = raw.replace(/\s+/g, ' ').trim();
    if (!clean) continue;
    const lower = clean.toLowerCase();
    const hitIndex = lowerWords.map(w => lower.indexOf(w)).find(idx => idx >= 0);
    if (hitIndex !== undefined) {
      if (clean.length <= max) return clean;
      const start = Math.max(0, hitIndex - 50);
      const slice = clean.slice(start, start + max).trim();
      return (start > 0 ? '…' : '') + slice + (start + max < clean.length ? '…' : '');
    }
  }
  const fallback = texts.find(t => t && t.trim())?.replace(/\s+/g, ' ').trim() ?? '';
  return fallback.length > max ? fallback.slice(0, max - 1).trimEnd() + '…' : fallback;
}

function personName(p?: { firstName: string | null; lastName: string | null } | null): string {
  if (!p) return '';
  return [p.firstName, p.lastName].filter(Boolean).join(' ').trim();
}

@Injectable()
export class TreeSearchService {
  constructor(
    private readonly db: PrismaService,
    private readonly access: TreeAccessService,
  ) {}

  async search(
    user: UserModel,
    treeId: string,
    input: { query?: unknown; types?: unknown; limit?: unknown },
  ): Promise<SearchResponse> {
    await this.access.assertView(user, treeId);
    const canContribute = await this.access.canContribute(user, treeId);

    if (typeof input?.query !== 'string' || UNSAFE_CHARS.test(input.query)) {
      throw new BadRequestException('Invalid search query');
    }
    const query = input.query.trim();
    if (!query || query.length > 200) {
      throw new BadRequestException('Search query must be 1 to 200 characters');
    }

    let limit = 20;
    if (input.limit !== undefined) {
      if (typeof input.limit !== 'number' || !Number.isInteger(input.limit) || input.limit < 1 || input.limit > 50) {
        throw new BadRequestException('Invalid search limit');
      }
      limit = input.limit;
    }

    const allowedKinds = canContribute ? [...PUBLIC_KINDS, ...EDITOR_KINDS] : [...PUBLIC_KINDS];
    let requestedKinds: SearchKind[] = allowedKinds;
    if (input.types !== undefined) {
      if (!Array.isArray(input.types) || input.types.some(t => typeof t !== 'string' || !ALL_KINDS.has(t))) {
        throw new BadRequestException('Invalid search types');
      }
      const allowedSet = new Set<SearchKind>(allowedKinds);
      requestedKinds = [...new Set(input.types as SearchKind[])].filter(k => allowedSet.has(k));
    }

    const words = tokenize(query);
    const contains = (word: string) => ({ contains: escapeLike(word), mode: 'insensitive' as const });

    const counts: Partial<Record<SearchKind, number>> = {};
    const results: SearchHit[] = [];

    const run = async (kind: SearchKind, fn: () => Promise<SearchHit[]>) => {
      if (!requestedKinds.includes(kind)) return;
      const hits = await fn();
      counts[kind] = hits.length;
      results.push(...hits);
    };

    const tasks: Promise<void>[] = [
      run('person', async () => {
        const rows = await this.db.person.findMany({
          where: {
            treeId,
            AND: words.map(w => ({
              OR: [
                { firstName: contains(w) },
                { lastName: contains(w) },
                { birthName: contains(w) },
                { nickname: contains(w) },
                { notes: contains(w) },
              ],
            })),
          },
          select: {
            id: true, firstName: true, lastName: true, birthName: true, nickname: true, notes: true,
          },
          orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
          take: limit,
        });
        return rows.map(p => ({
          kind: 'person',
          id: p.id,
          title: personName(p) || 'Unnamed person',
          subtitle: [p.birthName && `née ${p.birthName}`, p.nickname && `"${p.nickname}"`].filter(Boolean).join(' · ') || undefined,
          snippet: makeSnippet([p.notes, p.birthName, p.nickname, personName(p)], words),
          personId: p.id,
        }));
      }),

      run('event', async () => {
        const rows = await this.db.event.findMany({
          where: {
            OR: [{ person: { treeId } }, { union: { treeId } }],
            AND: words.map(w => {
              const upper = w.toUpperCase();
              const matchedTypes = ALL_EVENT_TYPES.filter(t => t.includes(upper));
              return {
                OR: [
                  ...(matchedTypes.length ? [{ type: { in: matchedTypes } }] : []),
                  { description: contains(w) },
                  { place: contains(w) },
                  { dateValue: contains(w) },
                  { notes: contains(w) },
                ],
              };
            }),
          },
          select: {
            id: true, type: true, description: true, dateValue: true, place: true, notes: true,
            personId: true, unionId: true,
            person: { select: { firstName: true, lastName: true } },
            union: {
              select: {
                partners: { where: { person: { treeId } }, select: { person: { select: { firstName: true, lastName: true } } } },
              },
            },
          },
          orderBy: [{ dateSort: 'asc' }, { id: 'asc' }],
          take: limit,
        });
        return rows.map(ev => {
          const owner = ev.person
            ? personName(ev.person)
            : ev.union?.partners.map(p => personName(p.person)).filter(Boolean).join(' & ') ?? '';
          const heading = ev.type === 'OTHER' && ev.description ? ev.description : ev.type;
          return {
            kind: 'event',
            id: ev.id,
            title: [heading, ev.dateValue].filter(Boolean).join(' · '),
            subtitle: [owner, ev.place].filter(Boolean).join(' · ') || undefined,
            snippet: makeSnippet([ev.notes, ev.description, ev.place, ev.dateValue], words),
            personId: ev.personId ?? undefined,
            unionId: ev.unionId ?? undefined,
            eventId: ev.id,
            meta: { type: ev.type },
          };
        });
      }),

      run('source', async () => {
        const rows = await this.db.source.findMany({
          where: {
            treeId,
            AND: words.map(w => ({
              OR: [
                { title: contains(w) },
                { author: contains(w) },
                { publication: contains(w) },
                { repository: contains(w) },
                { notes: contains(w) },
              ],
            })),
          },
          select: { id: true, title: true, author: true, publication: true, repository: true, notes: true },
          orderBy: { title: 'asc' },
          take: limit,
        });
        return rows.map(s => ({
          kind: 'source',
          id: s.id,
          title: s.title,
          subtitle: [s.author, s.publication, s.repository].filter(Boolean).join(' · ') || undefined,
          snippet: makeSnippet([s.notes, s.publication, s.repository, s.author, s.title], words),
          sourceId: s.id,
        }));
      }),

      run('citation', async () => {
        const rows = await this.db.citation.findMany({
          where: {
            source: { treeId },
            OR: [
              { event: { OR: [{ person: { treeId } }, { union: { treeId } }] } },
              { person: { treeId } },
            ],
            AND: words.map(w => ({
              OR: [
                { page: contains(w) },
                { source: { title: contains(w) } },
                { source: { notes: contains(w) } },
              ],
            })),
          },
          select: {
            id: true, page: true, quality: true, sourceId: true, eventId: true, personId: true,
            source: { select: { title: true, notes: true } },
            person: { select: { firstName: true, lastName: true } },
            event: {
              select: {
                id: true, type: true, dateValue: true, personId: true, unionId: true,
                person: { select: { firstName: true, lastName: true } },
              },
            },
          },
          orderBy: { id: 'asc' },
          take: limit,
        });
        return rows.map(c => {
          const targetPersonId = c.event?.personId ?? c.personId ?? undefined;
          const targetName = personName(c.event?.person ?? c.person);
          return {
            kind: 'citation',
            id: c.id,
            title: c.source.title,
            subtitle: [targetName, c.event?.type, c.event?.dateValue].filter(Boolean).join(' · ') || undefined,
            snippet: makeSnippet([c.page, c.source.notes, c.source.title], words),
            personId: targetPersonId,
            unionId: c.event?.unionId ?? undefined,
            eventId: c.eventId ?? undefined,
            sourceId: c.sourceId,
            meta: { quality: c.quality },
          };
        });
      }),

      run('claim', async () => {
        // Guests NEVER see quarantined or unreviewed claims.
        const rows = await this.db.evidenceClaim.findMany({
          where: {
            treeId,
            ...(canContribute ? {} : { reviewState: ClaimReviewState.ACCEPTED }),
            AND: words.map(w => ({
              OR: [
                { claim: contains(w) },
                { evidenceSummary: contains(w) },
                { conflicts: contains(w) },
                { reasoning: contains(w) },
              ],
            })),
          },
          select: {
            id: true, personId: true, eventId: true, unionId: true,
            claim: true, grade: true, reviewState: true,
            evidenceSummary: true, conflicts: true, reasoning: true,
            person: { select: { firstName: true, lastName: true } },
          },
          orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
          take: limit,
        });
        return rows.map(cl => ({
          kind: 'claim',
          id: cl.id,
          title: cl.claim,
          subtitle: [personName(cl.person), cl.grade, canContribute ? cl.reviewState : null].filter(Boolean).join(' · '),
          snippet: makeSnippet([cl.evidenceSummary, cl.conflicts, cl.reasoning, cl.claim], words),
          personId: cl.personId,
          unionId: cl.unionId ?? undefined,
          eventId: cl.eventId ?? undefined,
          meta: { grade: cl.grade, reviewState: cl.reviewState },
        }));
      }),
    ];

    // Strictly editor/owner-only tables: NEVER queried or counted for viewers/guests.
    if (canContribute) {
      tasks.push(
        run('task', async () => {
          const rows = await this.db.researchTask.findMany({
            where: {
              treeId,
              AND: words.map(w => ({
                OR: [
                  { question: contains(w) },
                  { collection: contains(w) },
                  { reference: contains(w) },
                  { notes: contains(w) },
                ],
              })),
            },
            select: {
              id: true, personId: true, eventId: true, question: true,
              collection: true, reference: true, notes: true, status: true, priority: true, outcome: true,
              person: { select: { firstName: true, lastName: true } },
            },
            orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
            take: limit,
          });
          return rows.map(t => ({
            kind: 'task',
            id: t.id,
            title: t.question,
            subtitle: [personName(t.person), t.status, t.collection].filter(Boolean).join(' · ') || undefined,
            snippet: makeSnippet([t.notes, t.reference, t.collection, t.question], words),
            personId: t.personId ?? undefined,
            eventId: t.eventId ?? undefined,
            meta: { status: t.status, priority: t.priority, outcome: t.outcome },
          }));
        }),

        run('transcription', async () => {
          const rows = await this.db.transcription.findMany({
            where: {
              media: { treeId },
              AND: words.map(w => ({
                OR: [
                  { text: contains(w) },
                  { media: { title: contains(w) } },
                ],
              })),
            },
            select: {
              mediaId: true, text: true, language: true,
              media: {
                select: {
                  title: true,
                  links: { select: { personId: true, eventId: true, sourceId: true }, take: 1 },
                },
              },
            },
            orderBy: { updatedAt: 'desc' },
            take: limit,
          });
          return rows.map(tr => {
            const firstLink = tr.media.links[0];
            return {
              kind: 'transcription',
              id: tr.mediaId,
              title: tr.media.title || 'Document transcription',
              subtitle: tr.language.toUpperCase(),
              snippet: makeSnippet([tr.text], words),
              mediaId: tr.mediaId,
              personId: firstLink?.personId ?? undefined,
              eventId: firstLink?.eventId ?? undefined,
              sourceId: firstLink?.sourceId ?? undefined,
            };
          });
        }),

        run('searchLog', async () => {
          const rows = await this.db.searchLog.findMany({
            where: {
              treeId,
              AND: words.map(w => ({
                OR: [
                  { repository: contains(w) },
                  { collection: contains(w) },
                  { queryTerms: contains(w) },
                  { dateRange: contains(w) },
                  { notes: contains(w) },
                ],
              })),
            },
            select: {
              id: true, personId: true, repository: true, collection: true,
              queryTerms: true, dateRange: true, outcome: true, notes: true, searchedAt: true,
              person: { select: { firstName: true, lastName: true } },
            },
            orderBy: [{ searchedAt: 'desc' }, { id: 'asc' }],
            take: limit,
          });
          return rows.map(log => ({
            kind: 'searchLog',
            id: log.id,
            title: [log.repository, log.collection].filter(Boolean).join(' — '),
            subtitle: [personName(log.person), log.outcome, log.dateRange].filter(Boolean).join(' · ') || undefined,
            snippet: makeSnippet([log.notes, log.queryTerms, log.collection, log.repository], words),
            personId: log.personId ?? undefined,
            meta: { outcome: log.outcome, searchedAt: log.searchedAt.toISOString() },
          }));
        }),
      );
    }

    await Promise.all(tasks);

    return {
      query,
      canContribute,
      total: results.length,
      counts,
      results,
    };
  }
}
