/** @file Verify SQLite upgrades keep queue barriers and avoid sorting across replay states. */

import { openDatabaseAsync } from 'expo-sqlite';
import { openOutboxDatabase } from './database';

// Only the Jest host runs SQLite directly. Keep Node types out of the Expo runtime.
const { DatabaseSync } = jest.requireActual<{
    DatabaseSync: new (name: string) => {
        exec(sql: string): void;
        prepare(sql: string): { get(...args: string[]): unknown; all(...args: string[]): { detail: string }[] };
        close(): void;
    };
}>('node:sqlite');

jest.mock('expo-sqlite', () => ({ openDatabaseAsync: jest.fn() }));

it('preserves existing failed entries and selects the namespace head without sorting', async () => {
    const db = new DatabaseSync(':memory:');
    try {
        db.exec(`
            CREATE TABLE queued_mutations(sequence INTEGER PRIMARY KEY, namespace TEXT, state TEXT);
            CREATE INDEX queued_mutations_replay_order ON queued_mutations(namespace, state, sequence);
            PRAGMA user_version = 1;
            INSERT INTO queued_mutations VALUES (1, 'other', 'pending'), (2, 'mine', 'failed'), (3, 'mine', 'pending');
        `);
        (openDatabaseAsync as jest.Mock).mockResolvedValue({ execAsync: async (sql: string) => db.exec(sql) });
        await openOutboxDatabase();
        const query = 'SELECT * FROM queued_mutations WHERE namespace = ? ORDER BY sequence ASC LIMIT 1';
        expect(db.prepare(query).get('mine')).toMatchObject({ sequence: 2, state: 'failed' });
        expect(db.prepare('PRAGMA user_version').get()).toMatchObject({ user_version: 2 });
        const plan = db.prepare('EXPLAIN QUERY PLAN ' + query).all('mine').map(row => row.detail).join(' ');
        expect(plan).toContain('queued_mutations_fifo');
        expect(plan).not.toContain('TEMP B-TREE');
    } finally {
        db.close();
    }
});
