import type { ClientMessage, Media, MediaKind, MediaSource, PlayerCaps } from './protocol';
import { isSeatId } from './protocol';

/** §14: reject malformed/unknown wire messages before the DO mutates state. */
const STATES = new Set<string>(['loading', 'ready', 'playing', 'stalled', 'blocked', 'error']);
const REASONS = new Set<string>(['buffering', 'ad', 'manual', 'error']);
const COMMANDS = new Set<string>(['cmd.play', 'cmd.pause', 'cmd.seek', 'cmd.rate', 'cmd.load', 'cmd.resync']);
const MEDIA_KINDS = new Set<string>(['vk', 'youtube', 'local', 'url']);

// Границы доверия: отвергаем «нелепые» значения до мутации состояния (P0-3).
const MAX_ID = 200;
const MAX_TITLE = 300;
const MAX_NAME = 64;
const MAX_COLOR = 32;
const MAX_TZ = 64;
const MAX_DEVICE = 80;
const MAX_CMD = 80;
const MAX_SOURCE_STR = 2048;
const MAX_RATE = 4;
/** P3: upper bound for react/proposal/progress positions (and progress duration). */
const MAX_POS = 1e9;
const COLOR_RE = /^#[0-9a-f]{6}$/i;
// Только безопасные схемы; никаких javascript:/data:/file:/vbscript:.
const SAFE_URL_SCHEMES = new Set(['http:', 'https:', 'blob:']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function num(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function int(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value);
}

/** P3: optional `number | null` field. */
function optNumOrNull(value: unknown): boolean {
  return value === undefined || value === null || num(value);
}

function str(value: unknown, max = 200): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max;
}

function isColor(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_COLOR && COLOR_RE.test(value);
}

/** Безопасный URL: валидный абсолютный URL без управляющих символов и безопасной схемы. */
export function safeUrl(value: unknown, max = MAX_SOURCE_STR): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > max) return false;
  // eslint-disable-next-line no-control-regex -- намеренно отвергаем управляющие символы в URL.
  if (/[\u0000-\u0020]/.test(value)) return false;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  return SAFE_URL_SCHEMES.has(parsed.protocol.toLowerCase());
}

function isMediaKind(value: unknown): value is MediaKind {
  return typeof value === 'string' && MEDIA_KINDS.has(value);
}

function commandBase(m: Record<string, unknown>): boolean {
  return str(m.cmdId, MAX_CMD) && int(m.baseUserSeq) && int(m.epoch) &&
    m.baseUserSeq >= 0 && m.epoch >= 0;
}

/** Дискриминированная проверка `MediaSource` по `kind`. */
function mediaSource(kind: MediaKind, value: unknown): value is MediaSource {
  if (!isRecord(value) || value.kind !== kind) return false;
  switch (kind) {
    case 'vk':
      return str(value.oid, MAX_SOURCE_STR) && str(value.videoId, MAX_SOURCE_STR) &&
        safeUrl(value.embedUrl) &&
        (value.hash === undefined || (typeof value.hash === 'string' && value.hash.length <= MAX_SOURCE_STR));
    case 'youtube':
      return str(value.videoId, MAX_SOURCE_STR) && safeUrl(value.embedUrl);
    case 'local':
      return safeUrl(value.url) && str(value.fingerprint, MAX_SOURCE_STR);
    case 'url':
      return safeUrl(value.url);
  }
}

function media(value: unknown): value is Media {
  if (!isRecord(value)) return false;
  const kind = value.kind;
  if (!isMediaKind(kind)) return false;
  if (!str(value.id, MAX_ID) || !str(value.title, MAX_TITLE)) return false;
  if (!num(value.duration) || value.duration < 0) return false;
  if (!mediaSource(kind, value.source)) return false;
  // `poster` опционален; если задан — должен быть строкой разумной длины.
  // F8: `poster`, if present, must be a safe URL (http/https/blob).
  if (value.poster !== undefined && !safeUrl(value.poster)) return false;
  return true;
}

const CAP_BOOLS = ['fineRate', 'preciseSeek', 'reportsBuffering', 'canHideControls', 'canDetectAds', 'supportsPiP', 'hasVolume'] as const;
const CAP_NUMS = ['seekAccuracySec', 'timeResolutionMs', 'latencyMs'] as const;

function playerCaps(value: unknown): value is PlayerCaps {
  if (!isRecord(value)) return false;
  for (const key of CAP_BOOLS) if (typeof value[key] !== 'boolean') return false;
  for (const key of CAP_NUMS) {
    const n = value[key];
    if (!num(n) || n < 0) return false;
  }
  return true;
}

export function isClientMessage(value: unknown): value is ClientMessage {
  if (!isRecord(value)) return false;
  const m = value;
  if (typeof m.type !== 'string') return false;
  switch (m.type) {
    case 'hello':
      return int(m.v) && str(m.deviceId, MAX_DEVICE) && str(m.tz, MAX_TZ) &&
        int(m.lastSeq) && m.lastSeq >= 0 && playerCaps(m.caps) &&
        (!('seatHint' in m) || isSeatId(m.seatHint)) &&
        (!('takeSeat' in m) || typeof m.takeSeat === 'boolean') &&
        (!('name' in m) || (typeof m.name === 'string' && m.name.length <= MAX_NAME)) &&
        (!('color' in m) || isColor(m.color));
    case 'ping':
      return num(m.t0) && num(m.id);
    case 'report':
      return str(m.mediaId, MAX_ID) && int(m.epoch) && m.epoch >= 0 && typeof m.state === 'string' && STATES.has(m.state) &&
        (m.reason === undefined || (typeof m.reason === 'string' && REASONS.has(m.reason))) &&
        num(m.pos) && num(m.rate) && num(m.rtt) &&
        typeof m.ended === 'boolean' && typeof m.adSuspect === 'boolean' &&
        // P3: optional diagnostic fields must be finite number | null (videoId: string | null per protocol)
        optNumOrNull(m.bufferedAhead) && optNumOrNull(m.drift) && optNumOrNull(m.startLate) &&
        (m.videoId === undefined || m.videoId === null || (typeof m.videoId === 'string' && m.videoId.length <= MAX_ID));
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
      return str(m.emoji, 16) && num(m.pos) && m.pos >= 0 && m.pos <= MAX_POS && // P3 upper bound
        (!('kind' in m) || m.kind === 'moment' || m.kind === 'pulse');
    case 'hold':
      return str(m.emoji, 16) && (!('until' in m) || num(m.until));
    case 'proposal':
      return m.action === 'seek' && num(m.pos) && m.pos >= 0 && m.pos <= MAX_POS; // P3 upper bound
    case 'progress':
      return num(m.pos) && m.pos >= 0 && m.pos <= MAX_POS && // P3 upper bound
        num(m.duration) && m.duration >= 0 && m.duration <= MAX_POS;
    case 'queue.add':
      return media(m.media);
    case 'queue.move':
      return str(m.id, MAX_ID) && (m.dir === -1 || m.dir === 1);
    case 'seen':
      return str(m.id, MAX_ID);
    case 'rating':
      // §20 №10: unknown emoji is a legitimate «skip»; the server decides.
      return !('emoji' in m) || (typeof m.emoji === 'string' && m.emoji.length <= 16);
    default: {
      const type = m.type;
      if (!COMMANDS.has(type)) return false;
      if (!commandBase(m)) return false;
      if (type === 'cmd.seek' && !(num(m.pos) && m.pos >= 0)) return false;
      if (type === 'cmd.rate' && !(num(m.rate) && m.rate > 0 && m.rate <= MAX_RATE)) return false;
      if (type === 'cmd.load' && !media(m.media)) return false;
      return true;
    }
  }
}
