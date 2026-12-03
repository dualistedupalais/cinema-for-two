import { DatabaseSync } from 'node:sqlite';

/** In-memory SQLite-backed `DurableObjectStorage` (Node, no Render). */
export class MemoryStorage implements DurableObjectStorage {
  private readonly db: DatabaseSync;
  private alarm: number | null = null;
  readonly sql: SqlStorage;

  constructor() {
    this.db = new DatabaseSync(':memory:');
    this.sql = {
      exec: <T = unknown>(query: string, ...bindings: unknown[]): SqlStorageCursor<T> => {
        // Schema strings contain multiple `;`-separated statements.
        if (!/\?/.test(query) && /;\s*$/.test(query.trim()) && !/\b(SELECT|INSERT|REPLACE|UPDATE|DELETE)\b/i.test(query)) {
          this.db.exec(query);
          return { toArray: () => [] };
        }
        const stmt = this.db.prepare(query);
        if (/^\s*(SELECT|PRAGMA)\b/i.test(query)) {
          const rows = stmt.all(...(bindings as never[])) as T[];
          return { toArray: () => rows };
        }
        stmt.run(...(bindings as never[]));
        return { toArray: () => [] };
      },
    };
  }

  async setAlarm(scheduledTime: number): Promise<void> { this.alarm = scheduledTime; }
  async getAlarm(): Promise<number | null> { return this.alarm; }
  async deleteAlarm(): Promise<void> { this.alarm = null; }
  async deleteAll(): Promise<void> { this.db.exec('DELETE FROM room; DELETE FROM seat; DELETE FROM state; DELETE FROM idle_state;'); }
}
