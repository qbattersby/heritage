// Modified 2026-12-29. AGPL-3.0-only.
import type { Prisma } from '../generated/prisma/client';

// Every transaction that changes account or tree access takes this lock first.
// PostgreSQL releases it on both commit and rollback, including across workers.
export async function lockAccess(tx: Prisma.TransactionClient) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(924011, 1)`;
}
