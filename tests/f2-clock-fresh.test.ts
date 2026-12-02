import { describe, expect, it } from 'vitest';
import { reconcile } from '../src/client/sync/reconciler';
import { INITIAL_RECONCILE_STATE, type ReconcileInput } from '../src/client/sync/reconcileState';
import { HTML5_PROFILE } from '../src/client/sync/drift';
import { emptyPlayback } from '../src/sim/worldHelpers';
import type { Media, PlayerCaps } from '../src/shared/protocol';

const caps: PlayerCaps = {
  fineRate: true, preciseSeek: true, seekAccuracySec: 0.1, reportsBuffering: true,
  canHideControls: true, canDetectAds: false, timeResolutionMs: 50, supportsPiP: false,
  hasVolume: true, latencyMs: 0,
};

const media: Media = { id: 'm1', kind: 'url', title: 't', duration: 100, source: { kind: 'url', url: 'https://x/v.mp4' } };

function baseInput(over: Partial<ReconcileInput>): ReconcileInput {
  const playback = { ...emptyPlayback(), intent: 'play' as const, startAt: 1000, anchorAt: 1000, pos: 0, epoch: 1, userSeq: 1, seq: 1 };
  return {
    now: 5000,
    serverNow: 5000,
    media,
    playback,
    seatId: 'A',
    mediaKey: 'k',
    caps,
    localPos: 0,
    bufferedAhead: null,
    duration: 100,
    clockOffset: 0,
    profile: HTML5_PROFILE,
    clockFresh: false,
    rtt: 0,
    iframeFallback: false,
    lastSystemEventAt: null,
    manual: false,
    idle: false,
    adSuspect: false,
    roomSeq: 1,
    events: [],
    ...over,
  };
}

const kinds = (effects: readonly { kind: string }[]) => effects.map((e) => e.kind);

describe('F2: uncalibrated clock must not emit seek/load with a target position', () => {
  it('applyMedia: no load when intent=play & startAt set & clockFresh=false', () => {
    const r = reconcile(INITIAL_RECONCILE_STATE, baseInput({ clockFresh: false }));
    expect(kinds(r.effects)).not.toContain('load');
  });

  it('applyMedia: retries load after calibration (clockFresh=true)', () => {
    const first = reconcile(INITIAL_RECONCILE_STATE, baseInput({ clockFresh: false }));
    const second = reconcile(first.state, baseInput({ clockFresh: true }));
    expect(kinds(second.effects)).toContain('load');
  });

  it('join-snap: no seek when intent=play & startAt set & clockFresh=false', () => {
    const r = reconcile(
      { ...INITIAL_RECONCILE_STATE, mediaId: 'm1', lastEpoch: 0, lastUserSeq: 0 },
      baseInput({ clockFresh: false, events: [{ kind: 'join', at: 5000 }] }),
    );
    expect(kinds(r.effects)).not.toContain('seek');
  });

  it('join-snap: seeks after calibration', () => {
    const blocked = reconcile(
      { ...INITIAL_RECONCILE_STATE, mediaId: 'm1', lastEpoch: 0, lastUserSeq: 0 },
      baseInput({ clockFresh: false, events: [{ kind: 'join', at: 5000 }] }),
    );
    const r = reconcile(
      blocked.state,
      baseInput({ clockFresh: true, events: [{ kind: 'join', at: 5000 }] }),
    );
    expect(kinds(r.effects)).toContain('seek');
  });

  it('not blocked when paused (startAt null) even if clockFresh=false', () => {
    const r = reconcile(
      INITIAL_RECONCILE_STATE,
      baseInput({ clockFresh: false, playback: { ...emptyPlayback(), intent: 'pause', startAt: null } }),
    );
    expect(kinds(r.effects)).toContain('load');
  });
});
