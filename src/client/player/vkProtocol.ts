import type { PlayerCaps } from '../../shared/protocol';
import { VK_EMBED_ORIGIN, vkFrameOrigin } from '../../shared/vkHosts';

/** §9.1/§9.4: canonical VK origin; the vk.ru alias is accepted from export code. */
export const VK_ORIGIN = VK_EMBED_ORIGIN;

export const VK_PROFILE: PlayerCaps = {
  fineRate: false,
  preciseSeek: true,
  seekAccuracySec: 0.001,
  reportsBuffering: false,
  canHideControls: false,
  canDetectAds: false,
  timeResolutionMs: 265,
  supportsPiP: false,
  hasVolume: false,
  latencyMs: 60,
};

export type VkPlayerState = 'unstarted' | 'playing' | 'paused';
export type VkEvent =
  | 'LOADED_IN_IFRAME' | 'inited' | 'qualitychange' | 'seeked' | 'started'
  | 'resumed' | 'paused' | 'timeupdate' | 'volumechange' | 'autoplaySoundProhibited';

export interface VkSnapshot {
  event: VkEvent;
  time: number | null;
  duration: number | null;
  state: VkPlayerState | null;
  videoId: string | null;
  muted: boolean | null;
  receivedAt: number;
}

const EVENTS = new Set<VkEvent>([
  'LOADED_IN_IFRAME', 'inited', 'qualitychange', 'seeked', 'started',
  'resumed', 'paused', 'timeupdate', 'volumechange', 'autoplaySoundProhibited',
]);
const STATES = new Set<VkPlayerState>(['unstarted', 'playing', 'paused']);

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** §9.1: unknown envelopes are ignored; every accepted event carries a full snapshot. */
export function parseVkMessage(data: unknown, now: number): VkSnapshot | null {
  if (typeof data !== 'object' || data === null) return null;
  const raw = data as Record<string, unknown>;
  const event = raw.topic === 'LOADED_IN_IFRAME' && raw.data === null ? 'LOADED_IN_IFRAME' : raw.event;
  if (typeof event !== 'string' || !EVENTS.has(event as VkEvent)) return null;
  const state = STATES.has(raw.state as VkPlayerState) ? (raw.state as VkPlayerState) : null;
  const videoId = typeof raw.videoId === 'string' ? raw.videoId : null;
  const muted = typeof raw.muted === 'boolean' ? raw.muted : null;
  return {
    event: event as VkEvent,
    time: num(raw.time),
    duration: num(raw.duration),
    state,
    videoId,
    muted,
    receivedAt: now,
  };
}

export function vkPlayerOrigin(embedUrl: string): string {
  return vkFrameOrigin(embedUrl) ?? VK_ORIGIN;
}

export function isVkMessage(
  event: { origin: string; source: unknown },
  frame: { contentWindow: unknown; src?: string },
): boolean {
  if (frame.contentWindow === null || event.source !== frame.contentWindow) return false;
  const origin = frame.src === undefined ? VK_ORIGIN : vkFrameOrigin(frame.src);
  return origin !== null && event.origin === origin;
}

/** §9.1: `seek` takes a flat `time`; nested `params.time` does not work. */
export function vkCommand(method: 'play' | 'pause' | 'mute' | 'unmute' | 'seek', time = 0): object {
  return method === 'seek' ? { method, time } : { method, params: {} };
}

/** §9.1: `t` is mandatory even for zero; it is taken from the server playback, never from history. */
export function vkEmbedUrl(
  oid: string,
  videoId: string,
  hash: string | undefined,
  t: number,
  origin: string = VK_ORIGIN,
): string {
  const query = [
    `oid=${encodeURIComponent(oid)}`,
    `id=${encodeURIComponent(videoId)}`,
    ...(hash ? [`hash=${encodeURIComponent(hash)}`] : []),
    'hd=2',
    'js_api=1',
    `t=${Number.isFinite(t) ? Math.max(0, t) : 0}`,
  ].join('&');
  return `${origin}/video_ext.php?${query}`;
}
