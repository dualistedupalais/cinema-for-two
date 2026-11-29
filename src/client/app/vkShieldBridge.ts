/** §9.2(7)/§9.3: glue between VK snapshots, the pure shield core and the UI. */
import type { VkSnapshot } from '../player/vkProtocol';
import {
  ackVkShield, armVkShield, clearVkAd, failVkShield, INITIAL_VK_SHIELD, suspectVkAd, tickVkShield,
  type VkGate, type VkShield,
} from '../player/vkShield';
import { isAdOver, isAdPause } from '../player/vkAds';
import type { LedgerEntry } from '../sync/ledger';

export interface ShieldContext {
  now: number;
  ledger: readonly LedgerEntry[];
  lastSystemEventAt: number | null;
  errorText?: string | null;
  onNotice: (text: string | null) => void;
}

export interface VkShieldBridge {
  readonly gate: VkGate;
  readonly suspected: boolean;
  arm(ctx: ShieldContext): void;
  onSnapshot(snap: VkSnapshot, ctx: ShieldContext): void;
  tick(now: number): void;
  sound(ctx: ShieldContext): void;
  settings(ctx: ShieldContext): void;
  ad(ctx: ShieldContext): void;
  notAd(ctx: ShieldContext): void;
  error(ctx: ShieldContext): void;
  reset(): void;
}

const AD_TEXT = 'Похоже, реклама. Проверь плеер.';

export function createVkShieldBridge(): VkShieldBridge {
  let shield: VkShield = INITIAL_VK_SHIELD;
  const raise = (ctx: ShieldContext): void => {
    if (shield.gate === null) shield = { ...shield, gate: 'sound' };
  };
  return {
    get gate() { return shield.gate; },
    get suspected() { return shield.adSuspected; },
    arm(ctx) { shield = armVkShield(ctx.now); },
    onSnapshot(snap, ctx) {
      if (snap.event === 'inited') {
        shield = armVkShield(ctx.now);
        return;
      }
      if (snap.event === 'autoplaySoundProhibited'
        || ((snap.event === 'volumechange' || snap.event === 'started' || snap.event === 'resumed')
          && snap.muted === true)) raise(ctx);
      if (snap.event === 'paused' && isAdPause({
        at: snap.receivedAt, now: ctx.now, ledger: ctx.ledger,
        lastSystemEventAt: ctx.lastSystemEventAt, shieldRaised: shield.gate !== null,
      })) {
        shield = suspectVkAd(shield);
        ctx.onNotice(AD_TEXT);
      } else if ((snap.event === 'started' || snap.event === 'resumed')
        && shield.adSuspected && isAdOver(ctx.ledger, ctx.now)) {
        shield = clearVkAd(shield);
        ctx.onNotice(null);
      }
    },
    tick(now) { shield = tickVkShield(shield, now); },
    sound(ctx) { shield = ackVkShield(shield, ctx.now); },
    settings(ctx) { shield = ackVkShield(shield, ctx.now); },
    ad(ctx) { shield = suspectVkAd(shield); ctx.onNotice(AD_TEXT); },
    notAd(ctx) { shield = clearVkAd(shield); ctx.onNotice(null); },
    error(ctx) { shield = failVkShield(shield); ctx.onNotice(ctx.errorText ?? null); },
    reset() { shield = INITIAL_VK_SHIELD; },
  };
}
