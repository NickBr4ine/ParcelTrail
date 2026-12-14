import { DatabaseSync } from 'node:sqlite';

export const statuses = ['created', 'in_transit', 'delivered', 'cancelled'] as const;
export type Status = typeof statuses[number];

const transitions: Record<Status, Status[]> = {
  created: ['in_transit', 'cancelled'],
  in_transit: ['delivered'],
  delivered: [],
  cancelled: [],
};

interface Entry {
  position: number;
  eventId: string | null;
  status: Status;
  recordedAt: string;
}

export class RequestError extends Error {
  constructor(readonly code: number, message: string) {
    super(message);
  }
}

export class Ledger {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA busy_timeout = 3000;
      CREATE TABLE IF NOT EXISTS parcel_events (
        parcel_id TEXT NOT NULL,
        position INTEGER NOT NULL,
        event_id TEXT,
        status TEXT NOT NULL,
        recorded_at TEXT NOT NULL,
        PRIMARY KEY (parcel_id, position),
        UNIQUE (parcel_id, event_id)
      ) STRICT;
    `);
  }

  close() {
    this.db.close();
  }

  private history(id: string): Entry[] {
    return this.db.prepare(`
      SELECT position, event_id AS eventId, status, recorded_at AS recordedAt
      FROM parcel_events WHERE parcel_id = ? ORDER BY position
    `).all(id) as unknown as Entry[];
  }

  read(id: string) {
    const history = this.history(id);
    const current = history.at(-1);
    if (!current) throw new RequestError(404, 'Parcel not found');
    return { id, status: current.status, history };
  }

  // A single append-only history supplies both the current state and replay keys.
  private append(id: string, position: number, eventId: string | null, status: Status) {
    this.db.prepare(`
      INSERT INTO parcel_events (parcel_id, position, event_id, status, recorded_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(id, position, eventId, status, new Date().toISOString());
  }

  private transaction<T>(run: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = run();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  create(id: string) {
    return this.transaction(() => {
      if (this.history(id).length) throw new RequestError(409, 'Parcel already exists');
      this.append(id, 1, null, 'created');
      return this.read(id);
    });
  }

  advance(id: string, eventId: string, status: Status) {
    return this.transaction(() => {
      const parcel = this.read(id);
      // Check for retries before validating the transition, even in terminal states.
      const previous = parcel.history.find(entry => entry.eventId === eventId);
      if (previous) {
        if (previous.status !== status) throw new RequestError(409, 'Event ID already used for another status');
        return { ...parcel, duplicate: true };
      }
      if (!transitions[parcel.status].includes(status)) {
        throw new RequestError(409, `Cannot move from ${parcel.status} to ${status}`);
      }
      this.append(id, parcel.history.length + 1, eventId, status);
      return { ...this.read(id), duplicate: false };
    });
  }
}
