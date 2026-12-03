import type { Playback, RoomState, SeatId } from '../src/shared/protocol';

export type AwayPolicy = 'wait' | 'ignore';

export type RoomRow = {
  roomId: string;
  secretHash: string;
  createdAt: number;
  awayPolicy: AwayPolicy;
  theme: string;
};

export type SeatRow = {
  seatId: SeatId;
  name: string;
  color: string;
  deviceId: string;
  tz: string;
  lastSeen: number;
};

export type IdleStateRow = {
  lastCommandAt: number;
  idleSince: number | null;
};

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS room (
    room_id TEXT PRIMARY KEY,
    secret_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    away_policy TEXT NOT NULL DEFAULT 'wait',
    theme TEXT NOT NULL DEFAULT 'dark'
  );
  CREATE TABLE IF NOT EXISTS seat (
    seat_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    color TEXT NOT NULL,
    device_id TEXT NOT NULL,
    tz TEXT NOT NULL,
    last_seen INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    snapshot TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS idle_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    last_command_at INTEGER NOT NULL,
    idle_since INTEGER
  );
`;

export function initStorage(storage: DurableObjectStorage): void {
  storage.sql.exec(SCHEMA);
}

export function loadRoom(storage: DurableObjectStorage): RoomRow | null {
  const rows = storage.sql
    .exec<RoomRow>(
      `SELECT room_id AS roomId, secret_hash AS secretHash, created_at AS createdAt,
              away_policy AS awayPolicy, theme
       FROM room LIMIT 1`,
    )
    .toArray();
  return rows[0] ?? null;
}

export function saveRoom(storage: DurableObjectStorage, room: RoomRow): void {
  storage.sql.exec(
    `INSERT OR REPLACE INTO room
       (room_id, secret_hash, created_at, away_policy, theme)
     VALUES (?, ?, ?, ?, ?)`,
    room.roomId,
    room.secretHash,
    room.createdAt,
    room.awayPolicy,
    room.theme,
  );
}

export function loadSeats(storage: DurableObjectStorage): SeatRow[] {
  return storage.sql
    .exec<SeatRow>(
      `SELECT seat_id AS seatId, name, color, device_id AS deviceId,
              tz, last_seen AS lastSeen
       FROM seat`,
    )
    .toArray();
}

export function saveSeat(storage: DurableObjectStorage, seat: SeatRow): void {
  storage.sql.exec(
    `INSERT OR REPLACE INTO seat
       (seat_id, name, color, device_id, tz, last_seen)
     VALUES (?, ?, ?, ?, ?, ?)`,
    seat.seatId,
    seat.name,
    seat.color,
    seat.deviceId,
    seat.tz,
    seat.lastSeen,
  );
}

/** P1-10: версия схемы снапшота; старые снапшоты без поля считаются версией 1. */
export const SNAPSHOT_VERSION = 1;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function num(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function int(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value);
}

function isPlayback(value: unknown): value is Playback {
  if (!isRecord(value)) return false;
  return (value.intent === 'play' || value.intent === 'pause') &&
    num(value.pos) && num(value.anchorAt) && num(value.rate) &&
    int(value.epoch) && int(value.seq) && int(value.userSeq) &&
    (value.by === null || value.by === 'A' || value.by === 'B') &&
    (value.startAt === null || num(value.startAt)) &&
    typeof value.ended === 'boolean';
}

/** P1-10: минимальная структурная проверка `RoomState`, чтобы не падать на битом снапшоте. */
function isRoomState(value: Record<string, unknown>): value is RoomState & Record<string, unknown> {
  if (value.media !== null && !isRecord(value.media)) return false;
  if (!isPlayback(value.playback)) return false;
  if (!isRecord(value.seats)) return false;
  if (!Array.isArray(value.chat) || !Array.isArray(value.queue)) return false;
  if (!Array.isArray(value.history) || !Array.isArray(value.moments)) return false;
  if (value.progress !== null && value.progress !== undefined && !isRecord(value.progress)) return false;
  return true;
}

export function loadState(storage: DurableObjectStorage): RoomState | null {
  const row = storage.sql
    .exec<{ snapshot: string }>('SELECT snapshot FROM state WHERE id = 1')
    .toArray()[0];
  if (!row) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.snapshot);
  } catch {
    return null; // повреждённый JSON → пустое состояние, а не падение DO
  }
  if (!isRecord(parsed)) return null;
  const version = parsed.schemaVersion;
  if (version !== undefined && version !== SNAPSHOT_VERSION) return null; // несовместимая версия → сброс
  if (!isRoomState(parsed)) return null;
  return parsed;
}

export function saveState(
  storage: DurableObjectStorage,
  state: RoomState,
  now: number,
): void {
  storage.sql.exec(
    `INSERT OR REPLACE INTO state (id, snapshot, updated_at) VALUES (1, ?, ?)`,
    JSON.stringify({ ...state, schemaVersion: SNAPSHOT_VERSION }),
    now,
  );
}

export function loadIdleState(storage: DurableObjectStorage): IdleStateRow | null {
  const row = storage.sql
    .exec<IdleStateRow>(
      `SELECT last_command_at AS lastCommandAt, idle_since AS idleSince
       FROM idle_state WHERE id = 1`,
    )
    .toArray()[0];
  return row ?? null;
}

export function saveIdleState(storage: DurableObjectStorage, state: IdleStateRow): void {
  storage.sql.exec(
    `INSERT OR REPLACE INTO idle_state (id, last_command_at, idle_since)
     VALUES (1, ?, ?)`,
    state.lastCommandAt,
    state.idleSince,
  );
}
