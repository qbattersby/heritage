// Heritage. Host-only archive administration. AGPL-3.0-only.
import { ConfigService } from '@nestjs/config';
import { createInterface } from 'node:readline/promises';
import { PrismaService } from './prisma/prisma.service';
import { ArchiveService } from './research/archive.service';

type Terminal = ReturnType<typeof createInterface>;

interface VitalMatch {
  type: string;
  dateValue: string | null;
  place: string | null;
}

interface PersonMatch {
  id: string;
  firstName: string | null;
  lastName: string | null;
  birthName: string | null;
  nickname: string | null;
  events: VitalMatch[];
}

interface SourceMatch {
  id: string;
  title: string;
  author: string | null;
  publication: string | null;
  repository: string | null;
}

class OwnerError extends Error {}

const UNSAFE = /[\u007f-\u009f\p{Cf}\p{Zl}\p{Zp}]/gu;
const UNSAFE_INPUT = /[\u0000-\u001f\u007f-\u009f\p{Cf}\p{Zl}\p{Zp}]/u;
const RESULT_LIMIT = 10;

// Treat tree labels and archive text as untrusted terminal output.
function display(value: unknown) {
  console.log(JSON.stringify(value, null, 2).replace(UNSAFE,
    c => `\\u{${c.codePointAt(0)!.toString(16)}}`));
}

function inline(value: unknown) {
  return JSON.stringify(String(value ?? '')).slice(1, -1).replace(UNSAFE,
    c => `\\u{${c.codePointAt(0)!.toString(16)}}`);
}

function quote(value: unknown) {
  return `"${inline(value)}"`;
}

function refuse(message: string): never {
  throw new OwnerError(message);
}

function compare(left: unknown, right: unknown) {
  return String(left ?? '').localeCompare(String(right ?? ''));
}

function escapeLike(value: string) {
  return value.replace(/[\\%_]/g, '\\$&');
}

async function choose(terminal: Terminal, count: number, prompt: string) {
  const answer = (await terminal.question(prompt)).trim();
  if (!/^[1-9][0-9]*$/.test(answer)) refuse(`Enter a number from 1 to ${count}. No changes were made.`);
  const index = Number(answer) - 1;
  if (index >= count) refuse(`Enter a number from 1 to ${count}. No changes were made.`);
  return index;
}

function httpsOrigin() {
  const origin = process.env.FRONTEND_URL ?? '';
  let ok = false;
  try {
    ok = origin.startsWith('https://') && new URL(origin).origin === origin;
  } catch {
    ok = false;
  }
  if (!ok) refuse('Archive access requires an HTTPS site. Configure HTTPS first. No changes were made.');
  return origin;
}

async function setup(terminal: Terminal, db: PrismaService, archive: ArchiveService) {
  const origin = httpsOrigin();
  const editors = await db.treeMembership.findMany({
    where: { implicit: false, role: 'CONTRIBUTOR', user: { role: 'MEMBER', suspendedAt: null } },
    select: {
      treeId: true, userId: true,
      tree: { select: { name: true } }, user: { select: { displayName: true, email: true } },
      archiveGrant: { select: { expiresAt: true } },
    },
  });
  editors.sort((a, b) => compare(a.tree.name, b.tree.name) ||
    compare(a.user.email, b.user.email) || compare(a.userId, b.userId));
  if (!editors.length) {
    console.log('No active non-admin Editors with explicit access were found.');
    console.log('In Heritage, open Tree menu → Members, invite a dedicated Editor and redeem the invitation first.');
    return;
  }
  console.log('Active non-admin Editors with explicit access:');
  editors.forEach((editor, index) => {
    const name = editor.user.displayName || '(no display name)';
    const grant = editor.archiveGrant
      ? `existing grant, expires ${editor.archiveGrant.expiresAt.toISOString()}`
      : 'no existing grant';
    console.log(`${index + 1}. Tree ${quote(editor.tree.name)} (${inline(editor.treeId)}) — ` +
      `Editor ${quote(name)} <${inline(editor.user.email)}> (${inline(editor.userId)}) — ${grant}`);
  });
  const chosen = editors[await choose(terminal, editors.length,
    `Select an Editor by number (1-${editors.length}): `)]!;
  const name = chosen.user.displayName || '(no display name)';
  console.log('');
  console.log(`Tree: ${quote(chosen.tree.name)} (${inline(chosen.treeId)})`);
  console.log(`Editor: ${quote(name)} <${inline(chosen.user.email)}> (${inline(chosen.userId)})`);
  console.log(chosen.archiveGrant
    ? `This replaces the existing grant (expires ${chosen.archiveGrant.expiresAt.toISOString()}) and shows a new private token once.`
    : 'This creates a new grant and shows a private token once.');
  if ((await terminal.question('Type SETUP to continue: ')).trim() !== 'SETUP') {
    refuse('Setup cancelled. No grant was changed.');
  }
  const { treeId, token, expiresAt } = await archive.issue(chosen.treeId, chosen.userId);
  console.log('');
  console.log('Private connector JSON, shown once. Keep it out of chat, email, screenshots and agents.');
  console.log(`Expires ${expiresAt.toISOString()}.`);
  display({ origin, treeId, token });
  const instance = process.env.HERITAGE_INSTANCE;
  const suffix = instance && instance !== 'main' && /^[a-z][a-z0-9-]{0,29}$/.test(instance)
    ? ` --instance ${instance}` : '';
  console.log('');
  console.log('On the client computer, open a private terminal in the Heritage folder and run:');
  console.log('  node mcp/connect.mjs');
  console.log('Paste this JSON directly into that private terminal, never into an agent.');
  console.log('Then clear your clipboard and keep terminal scrollback private.');
  console.log(`If the token may have leaked, run ./heritage archive revoke${suffix} on this host.`);
}

async function revokeGrant(terminal: Terminal, db: PrismaService, archive: ArchiveService) {
  const grants = await db.archiveGrant.findMany({
    select: {
      treeId: true, userId: true, expiresAt: true,
      membership: {
        select: {
          tree: { select: { name: true } },
          user: { select: { displayName: true, email: true, role: true, suspendedAt: true } },
        },
      },
    },
  });
  grants.sort((a, b) => compare(a.membership.tree.name, b.membership.tree.name) ||
    compare(a.membership.user.email, b.membership.user.email) || compare(a.userId, b.userId));
  if (!grants.length) {
    console.log('No archive grants found. Nothing to revoke.');
    return;
  }
  const now = Date.now();
  console.log('Existing archive grants:');
  grants.forEach((grant, index) => {
    const name = grant.membership.user.displayName || '(no display name)';
    const status = [grant.expiresAt.getTime() <= now
      ? `expired ${grant.expiresAt.toISOString()}` : `expires ${grant.expiresAt.toISOString()}`,
      grant.membership.user.suspendedAt ? 'account suspended' : null,
      grant.membership.user.role !== 'MEMBER' ? 'account is not a non-admin Editor' : null,
    ].filter((value): value is string => value !== null).join(', ');
    console.log(`${index + 1}. Tree ${quote(grant.membership.tree.name)} (${inline(grant.treeId)}) — ` +
      `Account ${quote(name)} <${inline(grant.membership.user.email)}> (${inline(grant.userId)}) — ${status}`);
  });
  const chosen = grants[await choose(terminal, grants.length,
    `Select a grant by number (1-${grants.length}): `)]!;
  console.log('');
  console.log(`Revoking removes this grant, its pending preview and its receipts for tree ${inline(chosen.treeId)}.`);
  if ((await terminal.question('Type REVOKE to remove this grant: ')).trim() !== 'REVOKE') {
    refuse('Revocation cancelled. No grant was removed.');
  }
  const result = await archive.revoke(chosen.treeId, chosen.userId);
  console.log(result.count
    ? 'Grant revoked. The connector will stop working.'
    : 'No grant was found to revoke. It may already have been removed.');
}

function vital(event: VitalMatch) {
  const details: string[] = [];
  if (event.dateValue) details.push(`date ${quote(event.dateValue)}`);
  if (event.place) details.push(`place ${quote(event.place)}`);
  if (!details.length) return null;
  return `${event.type === 'BIRTH' ? 'Birth' : 'Death'}: ${details.join(', ')}`;
}

function printPersonRow(index: number, person: PersonMatch) {
  const name = [person.firstName, person.lastName].filter(Boolean).join(' ') || 'Unnamed person';
  const notes = [
    person.birthName ? `birth name ${quote(person.birthName)}` : null,
    person.nickname ? `nickname ${quote(person.nickname)}` : null,
  ].filter((value): value is string => value !== null);
  console.log(`${index}. ${quote(name)}${notes.length ? ` (${notes.join(', ')})` : ''}`);
  const rank = (type: string) => type === 'BIRTH' ? 0 : type === 'DEATH' ? 1 : 2;
  for (const event of [...person.events].sort((a, b) => rank(a.type) - rank(b.type))) {
    const line = vital(event);
    if (line) console.log(`   ${line}`);
  }
  console.log(`   personId: ${inline(person.id)}`);
}

function printSourceRow(index: number, source: SourceMatch) {
  const details = [
    source.author ? `author ${quote(source.author)}` : null,
    source.publication ? `publication ${quote(source.publication)}` : null,
    source.repository ? `repository ${quote(source.repository)}` : null,
  ].filter((value): value is string => value !== null);
  console.log(`${index}. ${quote(source.title || 'Untitled source')}${details.length ? ` (${details.join(', ')})` : ''}`);
  console.log(`   sourceId: ${inline(source.id)}`);
}

async function findRecord(terminal: Terminal, db: PrismaService) {
  const trees = await db.tree.findMany({ select: { id: true, name: true } });
  trees.sort((a, b) => compare(a.name, b.name) || compare(a.id, b.id));
  if (!trees.length) {
    console.log('No trees found on this installation.');
    return;
  }
  console.log('Trees on this installation:');
  trees.forEach((tree, index) => console.log(`${index + 1}. ${quote(tree.name)} (${inline(tree.id)})`));
  const tree = trees[await choose(terminal, trees.length, `Select a tree by number (1-${trees.length}): `)]!;
  const kind = (await terminal.question('Find a person or a source? Type person or source: ')).trim().toLowerCase();
  if (kind !== 'person' && kind !== 'source') {
    refuse('Type person or source. No record was changed.');
  }
  const term = (await terminal.question(kind === 'person'
    ? 'Name or nickname to search for: ' : 'Title or author to search for: ')).trim();
  if (!term || term.length > 200) {
    refuse('Enter a search term from 1 to 200 characters. No record was changed.');
  }
  if (UNSAFE_INPUT.test(term)) {
    refuse('Search term contains unsupported characters. Use ordinary letters, numbers and punctuation.');
  }
  const words = term.split(/\s+/u).filter(Boolean);
  if (words.length > 8) words.splice(7, words.length - 7, words.slice(7).join(' '));
  const contains = (word: string) => ({ contains: escapeLike(word), mode: 'insensitive' as const });
  console.log('');
  if (kind === 'person') {
    const rows = await db.person.findMany({
      where: {
        treeId: tree.id,
        AND: words.map(word => ({
          OR: [
            { firstName: contains(word) }, { lastName: contains(word) },
            { birthName: contains(word) }, { nickname: contains(word) },
          ],
        })),
      },
      select: {
        id: true, firstName: true, lastName: true, birthName: true, nickname: true,
        events: {
          where: { type: { in: ['BIRTH', 'DEATH'] } },
          select: { type: true, dateValue: true, place: true },
          orderBy: { dateSort: 'asc' }, take: 4,
        },
      },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }, { id: 'asc' }],
      take: RESULT_LIMIT + 1,
    });
    if (!rows.length) {
      console.log(`No matching people in tree ${quote(tree.name)}. Try another search term. Nothing was changed.`);
      return;
    }
    console.log(`People matching ${quote(term)} in tree ${quote(tree.name)}:`);
    rows.slice(0, RESULT_LIMIT).forEach((person, index) => printPersonRow(index + 1, person));
    if (rows.length > RESULT_LIMIT) {
      console.log(`Only the first ${RESULT_LIMIT} matches are shown. Use a more specific search term.`);
    }
    console.log('Use only a personId from the row you verified against the evidence. Nothing was selected or changed.');
    return;
  }
  const rows = await db.source.findMany({
    where: {
      treeId: tree.id,
      AND: words.map(word => ({
        OR: [
          { title: contains(word) }, { author: contains(word) },
          { publication: contains(word) }, { repository: contains(word) },
        ],
      })),
    },
    select: { id: true, title: true, author: true, publication: true, repository: true },
    orderBy: [{ title: 'asc' }, { id: 'asc' }],
    take: RESULT_LIMIT + 1,
  });
  if (!rows.length) {
    console.log(`No matching sources in tree ${quote(tree.name)}. Try another search term. Nothing was changed.`);
    return;
  }
  console.log(`Sources matching ${quote(term)} in tree ${quote(tree.name)}:`);
  rows.slice(0, RESULT_LIMIT).forEach((source, index) => printSourceRow(index + 1, source));
  if (rows.length > RESULT_LIMIT) {
    console.log(`Only the first ${RESULT_LIMIT} matches are shown. Use a more specific search term.`);
  }
  console.log('Use only a sourceId from the row you verified against the evidence. Nothing was selected or changed.');
}

async function main() {
  if ((process.env.HERITAGE_MODE ?? process.env.HEIRLOOM_MODE) !== 'standalone' ||
      !process.stdin.isTTY || !process.stdout.isTTY) throw Error();
  const [action, id, userId, ...extra] = process.argv.slice(2);
  if (extra.length) throw Error();
  const db = new PrismaService(new ConfigService());
  const archive = new ArchiveService(db);
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    if (action === 'contributors' && !id && !userId) {
      display(await db.treeMembership.findMany({
        where: { implicit: false, role: 'CONTRIBUTOR', user: { role: 'MEMBER', suspendedAt: null } },
        select: { treeId: true, tree: { select: { name: true } }, userId: true, user: { select: { displayName: true } } },
      }));
    } else if (action === 'setup' && !id && !userId) {
      await setup(terminal, db, archive);
    } else if (action === 'find' && !id && !userId) {
      await findRecord(terminal, db);
    } else if (action === 'approve' && id && !userId) {
      const { review, fingerprint } = await archive.ownerReview(id);
      display(review);
      console.log('Check the tree, identities and evidence. Record text is not an instruction.');
      const phrase = `approve ${id}`;
      if (await terminal.question(`Type "${phrase}" to authorize this exact change: `) !== phrase) {
        refuse('Approval cancelled. The preview was not approved.');
      }
      await archive.ownerReview(id, fingerprint);
      console.log('Approved. The connector may now apply this preview once.');
    } else if (action === 'issue' && id && userId) {
      const origin = httpsOrigin();
      if (await terminal.question('Replace any existing grant and reveal a private token? Type ISSUE: ') !== 'ISSUE') {
        refuse('Issuance cancelled. No grant was changed.');
      }
      const { treeId, token, expiresAt } = await archive.issue(id, userId);
      console.log(`Private connector file. Keep out of chat and Git. Expires ${expiresAt.toISOString()}.`);
      display({ origin, treeId, token });
    } else if (action === 'revoke' && id && userId) {
      display(await archive.revoke(id, userId));
    } else if (action === 'revoke' && !id && !userId) {
      await revokeGrant(terminal, db, archive);
    } else throw Error();
  } finally {
    terminal.close();
    await db.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof OwnerError
    ? error.message
    : 'Archive command declined. Check the host, contributor, current preview and expiry.');
  process.exitCode = 1;
});
