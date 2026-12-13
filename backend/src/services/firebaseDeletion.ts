/** @file Authorize deletion once, retry only a durable project/UID binding and retain anonymous SQL completion evidence. */
import type { Auth, UserRecord } from 'firebase-admin/auth';
import type { FirebaseIdentity } from '@prisma/client';
import type prisma from '../config/database';
import { MS_PER_MINUTE } from '../utils/time';
import { revokeAccountCredentials } from './accountRevocation';

export type FirebaseProof = {
  userId: number;
  version: number;
  projectId: string;
  uid: string;
  authTime: number;
};

export type DeletionOutcome = 'rejected' | 'pending' | 'completed';
const BATCH_SIZE = 20;
// Allow another worker to resume an interrupted attempt on the next maintenance pass.
const CLAIM_MS = MS_PER_MINUTE / 2;
const PROVIDER_TIMEOUT_MS = 10_000;

/** Compare the same provider state during session reconciliation and final authorization. */
export function firebaseSecurityStamp(remote: UserRecord | null): string {
  return JSON.stringify([remote?.tokensValidAfterTime ?? null, remote?.email?.toLowerCase() ?? null, remote?.disabled ?? true, remote?.emailVerified ?? false]);
}

/** Apply the Firebase sign-in freshness window again after waiting for the account lock. */
export function recentAuthentication(authTime: number): boolean {
  const now = Math.floor(Date.now() / 1000);
  return Number.isFinite(authTime) && authTime >= now - 60 && authTime <= now + 30;
}

/** An attempt number fences late results from a previous worker, even after a restart. */
function binding(row: FirebaseIdentity) {
  return {
    user_id: row.user_id, project_id: row.project_id, uid: row.uid,
    deletion_operation_id: row.deletion_operation_id, deletion_attempt: row.deletion_attempt,
    deletion_pending_at: row.deletion_pending_at
  };
}

/** Coordinates one Firebase project's durable deletions without retaining credentials or retrying by email. */
export class FirebaseDeletions {
  /** Use the same provider and SQL connections as the credential authority. */
  constructor(private readonly auth: Auth, private readonly database: typeof prisma, private readonly projectId: string) {}

  /** Commit only a current proof from the authenticated account. A provider read failure aborts the transaction. */
  async request(userId: number, proof: FirebaseProof): Promise<DeletionOutcome> {
    if (proof.userId !== userId || proof.projectId !== this.projectId || !Number.isInteger(proof.version)) return 'rejected';
    return this.accept(userId, proof);
  }

  /** Compensate for failed sign-up only. No end-user route can select this mode. */
  async rollbackRegistration(userId: number): Promise<void> {
    await this.accept(userId, 'registration');
  }

  private async accept(userId: number, authorization: FirebaseProof | 'registration'): Promise<DeletionOutcome> {
    const claim = await this.database.$transaction(async tx => {
      // Serialize with revocation and session issuance. Check freshness AFTER waiting, before changing any authority.
      const locked = await tx.user.updateMany({
        where: { id: userId, ...(authorization !== 'registration' && { credential_security_version: authorization.version }) },
        data: { credential_security_version: { increment: 0 } }
      });
      if (!locked.count) return null;
      const identity = await tx.firebaseIdentity.findUnique({ where: { user_id: userId } });
      if (!identity || identity.project_id !== this.projectId || identity.deletion_pending_at) return null;
      if (authorization !== 'registration') {
        if (identity.uid !== authorization.uid) return null;
        const remote = await this.auth.getUser(identity.uid);
        if (remote.uid !== identity.uid || remote.disabled || firebaseSecurityStamp(remote) !== identity.security_stamp ||
            !recentAuthentication(authorization.authTime)) return null;
      }
      const now = new Date();
      await tx.user.update({ where: { id: userId }, data: { credential_security_version: { increment: 1 } } });
      const row = await tx.firebaseIdentity.update({
        where: { ...binding(identity) },
        data: { deletion_pending_at: now, deletion_last_attempt_at: now, deletion_attempt: { increment: 1 } }
      });
      await revokeAccountCredentials(tx, userId);
      return row;
    }, { timeout: 15000 });
    if (!claim) return 'rejected';
    return await this.finish(claim) ? 'completed' : 'pending';
  }

  /** Bound a stalled SDK call. Only confirmed deletion or explicit absence permits SQL cleanup. */
  private async deleteProvider(uid: string): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        this.auth.deleteUser(uid),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('Deletion timed out')), PROVIDER_TIMEOUT_MS);
        })
      ]);
    } catch (error) {
      if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'auth/user-not-found') throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  /** A failed or superseded attempt leaves the committed intent intact. Never infer completion from a missing row. */
  private async finish(claim: FirebaseIdentity): Promise<boolean> {
    try {
      await this.deleteProvider(claim.uid);
      return await this.database.$transaction(async tx => {
        // Keep user -> identity lock order consistent with reconciliation and the account cascade.
        const locked = await tx.user.updateMany({
          where: { id: claim.user_id }, data: { credential_security_version: { increment: 0 } }
        });
        if (!locked.count) return false;
        const current = await tx.firebaseIdentity.updateMany({
          where: binding(claim), data: { deletion_attempt: { increment: 1 } }
        });
        if (!current.count) return false;
        await tx.user.delete({ where: { id: claim.user_id } });
        await tx.accountDeletionReceipt.create({ data: { operation_id: claim.deletion_operation_id } });
        return true;
      });
    } catch {
      // No provider diagnostics or identifiers. The next maintenance pass reports aggregate backlog and failures.
      return false;
    }
  }

  /** Claim least recently attempted work first. Report only aggregate health, including failures before finalization. */
  async retry(): Promise<void> {
    const pending = { project_id: this.projectId, deletion_pending_at: { not: null } };
    const rows = await this.database.firebaseIdentity.findMany({
      where: { ...pending, OR: [{ deletion_last_attempt_at: null }, { deletion_last_attempt_at: { lte: new Date(Date.now() - CLAIM_MS) } }] },
      orderBy: [{ deletion_last_attempt_at: { sort: 'asc', nulls: 'first' } }, { deletion_pending_at: 'asc' }, { user_id: 'asc' }],
      take: BATCH_SIZE
    });
    let failures = 0;
    for (const row of rows) {
      try {
        const claim = { ...row, deletion_attempt: row.deletion_attempt + 1, deletion_last_attempt_at: new Date() };
        const result = await this.database.firebaseIdentity.updateMany({
          where: binding(row), data: { deletion_attempt: claim.deletion_attempt, deletion_last_attempt_at: claim.deletion_last_attempt_at }
        });
        if (result.count && !await this.finish(claim)) failures++;
      } catch { failures++; }
    }
    const backlog = await this.database.firebaseIdentity.aggregate({
      where: pending, _count: true, _min: { deletion_pending_at: true }
    });
    const oldest = backlog._min.deletion_pending_at;
    if (failures || oldest) console.warn('Firebase deletion maintenance', {
      failures, pending: backlog._count, oldestPendingMs: oldest ? Math.max(0, Date.now() - oldest.getTime()) : 0
    });
  }
}
