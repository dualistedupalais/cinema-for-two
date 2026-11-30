/** Glue between VK snapshots, the pure ad shield and the UI. */
import type { VkSnapshot } from '../player/vkProtocol';
import {
  armVkShield, clearVkAd, INITIAL_VK_SHIELD, suspectVkAd,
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
  arm(): void;
  onSnapshot(snap: VkSnapshot, ctx: ShieldContext): void;
  ad(ctx: ShieldContext): void;
  notAd(ctx: ShieldContext): void;
  error(ctx: ShieldContext): void;
  reset(): void;
}

const AD_TEXT = 'Похоже, реклама. Проверь плеер.';

export function createVkShieldBridge(): VkShieldBridge {
  let shield: VkShield = INITIAL_VK_SHIELD;
  return {
    get gate() { return shield.gate; },
    get suspected() { return shield.adSuspected; },
    arm() { shield = armVkShield(); },
    onSnapshot(snap, ctx) {
      if (snap.event === 'inited') {
        shield = armVkShield();
        return;
      }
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
    ad(ctx) { shield = suspectVkAd(shield); ctx.onNotice(AD_TEXT); },
    notAd(ctx) { shield = clearVkAd(shield); ctx.onNotice(null); },
    error(ctx) { shield = clearVkAd(shield); ctx.onNotice(ctx.errorText ?? null); },
    reset() { shield = INITIAL_VK_SHIELD; },
  };
}
