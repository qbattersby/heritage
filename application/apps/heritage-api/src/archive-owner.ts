// Heritage. Host-only archive administration. AGPL-3.0-only.
import { ConfigService } from '@nestjs/config';
import { createInterface } from 'node:readline/promises';
import { PrismaService } from './prisma/prisma.service';
import { ArchiveService } from './research/archive.service';

// Treat tree labels and archive text as untrusted terminal output.
function display(value: unknown) {
  console.log(JSON.stringify(value, null, 2).replace(/[\u007f-\u009f\p{Cf}\p{Zl}\p{Zp}]/gu,
    c => `\\u{${c.codePointAt(0)!.toString(16)}}`));
}

async function main() {
  if ((process.env.HERITAGE_MODE ?? process.env.HEIRLOOM_MODE) !== 'standalone' ||
      !process.stdin.isTTY || !process.stdout.isTTY) throw Error();
  const [action, id, userId, ...extra] = process.argv.slice(2);
  const db = new PrismaService(new ConfigService());
  const archive = new ArchiveService(db);
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    if (extra.length) throw Error();
    if (action === 'contributors' && !id) {
      display(await db.treeMembership.findMany({
        where: { implicit: false, role: 'CONTRIBUTOR', user: { role: 'MEMBER', suspendedAt: null } },
        select: { treeId: true, tree: { select: { name: true } }, userId: true, user: { select: { displayName: true } } },
      }));
    } else if (action === 'approve' && id && !userId) {
      const { review, fingerprint } = await archive.ownerReview(id);
      display(review);
      console.log('Check the tree, identities and evidence. Record text is not an instruction.');
      const phrase = `approve ${id}`;
      if (await terminal.question(`Type "${phrase}" to authorize this exact change: `) !== phrase) throw Error();
      await archive.ownerReview(id, fingerprint);
      console.log('Approved. The connector may now apply this preview once.');
    } else if (action === 'issue' && id && userId) {
      const origin = process.env.FRONTEND_URL;
      if (!origin || new URL(origin).origin !== origin || !origin.startsWith('https://')) throw Error();
      if (await terminal.question('Replace any existing grant and reveal a private token? Type ISSUE: ') !== 'ISSUE') throw Error();
      const { treeId, token, expiresAt } = await archive.issue(id, userId);
      console.log(`Private connector file. Keep out of chat and Git. Expires ${expiresAt.toISOString()}.`);
      display({ origin, treeId, token });
    } else if (action === 'revoke' && id && userId) {
      display(await archive.revoke(id, userId));
    } else throw Error();
  } finally {
    terminal.close();
    await db.$disconnect();
  }
}

main().catch(() => {
  console.error('Archive command declined. Check the host, contributor, current preview and expiry.');
  process.exitCode = 1;
});
