import type { ClientMessage, Media } from './protocol';

/** §14: reject malformed/unknown wire messages before the DO mutates state. */
const STATES = new Set(['loading', 'ready', 'playing', 'stalled', 'blocked', 'error']);
const REASONS = new Set(['buffering', 'ad', 'manual', 'error', undefined]);
const COMMANDS = new Set(['cmd.play', 'cmd.pause', 'cmd.seek', 'cmd.rate', 'cmd.load', 'cmd.resync']);


function num(value: unknown): boolean {
  return typeof value === 'number' && Number.isFinite(value);
}

function str(value: unknown, max = 200): boolean {
  return typeof value === 'string' && value.length > 0 && value.length <= max;
}

function commandBase(m: Record<string, unknown>): boolean {
  return str(m.cmdId, 80) && Number.isInteger(m.baseUserSeq) && Number.isInteger(m.epoch) &&
    (m.baseUserSeq as number) >= 0 && (m.epoch as number) >= 0;
}

function media(value: unknown): value is Media {
  if (!value || typeof value !== 'object') return false;
  const m = value as Record<string, unknown>;
  return str(m.id, 200) && str(m.title, 300) && num(m.duration) && (m.duration as number) >= 0 &&
    typeof m.kind === 'string' && ['vk', 'youtube', 'local', 'url'].includes(m.kind) &&
    !!m.source && typeof m.source === 'object';
}

export function isClientMessage(value: unknown): value is ClientMessage {
  if (!value || typeof value !== 'object') return false;
  const m = value as Record<string, unknown>;
  switch (m.type) {
    case 'hello':
      return str(m.deviceId, 80) && num(m.v) && str(m.tz, 64) && num(m.lastSeq) &&
        !!m.caps && typeof m.caps === 'object' &&
        (!('seatHint' in m) || m.seatHint === 'A' || m.seatHint === 'B');
    case 'ping':
      return num(m.t0) && num(m.id);
    case 'report':
      return str(m.mediaId, 200) && num(m.epoch) && STATES.has(m.state as string) &&
        REASONS.has(m.reason as string | undefined) && num(m.pos) && num(m.rate) && num(m.rtt) &&
        typeof m.ended === 'boolean' && typeof m.adSuspect === 'boolean';
    case 'presence':
      return typeof m.visible === 'boolean' &&
        (!('typing' in m) || typeof m.typing === 'boolean') &&
        (!('pip' in m) || typeof m.pip === 'boolean');
    case 'seat.profile':
      return (!('name' in m) || str(m.name, 64)) && (!('color' in m) || str(m.color, 32));
    case 'chat':
      // §20 №16: the server normalizes bad pos to null, so keep the message.
      return str(m.text, 10_000);
    case 'react':
      return str(m.emoji, 16) && num(m.pos) &&
        (!('kind' in m) || m.kind === 'moment' || m.kind === 'pulse');
    case 'hold':
      return str(m.emoji, 16) && (!('until' in m) || num(m.until));
    case 'proposal':
      return m.action === 'seek' && num(m.pos);
    case 'progress':
      return num(m.pos) && num(m.duration) && (m.duration as number) >= 0;
    case 'queue.add':
      return media(m.media);
    case 'queue.move':
      return str(m.id, 200) && (m.dir === -1 || m.dir === 1);
    case 'seen':
      return str(m.id, 200);
    case 'rating':
      // §20 №10: unknown emoji is a legitimate «skip»; the server decides.
      return !('emoji' in m) || (typeof m.emoji === 'string' && m.emoji.length <= 16);
    default:
      return COMMANDS.has(m.type as string) && commandBase(m) &&
        (m.type !== 'cmd.seek' || num(m.pos)) &&
        (m.type !== 'cmd.rate' || (num(m.rate) && (m.rate as number) > 0)) &&
        (m.type !== 'cmd.load' || media(m.media));
  }
}
