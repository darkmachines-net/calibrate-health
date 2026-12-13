/** @file Account-scoped transaction guards that serialize planning decisions with their input mutations. */

import { Prisma } from '@prisma/client';

// Prisma gives each interactive transaction a distinct client. Never cache on the root client.
const held = new WeakMap<object, Map<number, Promise<void>>>();

/** Acquire the account guard once per interactive transaction. Never reuse planning data after a write. */
export async function lockCaloriePlanningInputs(
    tx: Pick<Prisma.TransactionClient, '$executeRaw'>,
    userId: number
): Promise<void> {
    // Prisma supports nested $transaction calls. Only a root client can open a connection.
    if ('$connect' in tx && typeof tx.$connect === 'function') return acquireGuard(tx, userId);
    const accounts = held.get(tx) ?? new Map<number, Promise<void>>();
    const pending = accounts.get(userId);
    if (pending) return pending;
    const acquisition = acquireGuard(tx, userId);
    accounts.set(userId, acquisition);
    held.set(tx, accounts);
    try {
        await acquisition;
    } catch (error) {
        accounts.delete(userId);
        throw error;
    }
}

/** Invalidate stale snapshots and surface serialization conflicts through the common retry path. */
async function acquireGuard(tx: Pick<Prisma.TransactionClient, '$executeRaw'>, userId: number): Promise<void> {
    // A non-key no-op write both locks this account and invalidates older repeatable/
    // serializable snapshots. A SELECT lock alone would leave a waited-on snapshot stale.
    try {
        await tx.$executeRaw`UPDATE "User" SET "timezone" = "timezone" WHERE "id" = ${userId}`;
    } catch (error) {
        // Prisma wraps raw SQL serialization/deadlock errors in P2010.
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2010') {
            const adapterError = error.meta?.driverAdapterError as { cause?: { originalCode?: unknown } } | undefined;
            const databaseCode = error.meta?.code ?? adapterError?.cause?.originalCode;
            if (['40001', '40P01'].includes(String(databaseCode))) {
                throw new Prisma.PrismaClientKnownRequestError('Planning inputs changed while saving.', {
                    code: 'P2034', clientVersion: error.clientVersion
                });
            }
        }
        throw error;
    }
}
