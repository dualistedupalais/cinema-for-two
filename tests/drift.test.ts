import { describe, expect, it } from 'vitest';
import {
  decideCorrection,
  HTML5_PROFILE,
  INITIAL_DRIFT_STATE,
  VK_PROFILE,
  YT_PROFILE,
  type Correction,
  type DriftInput,
  type DriftProfile,
  type DriftState,
} from '../src/client/sync/drift';

function baseInput(overrides: Partial<DriftInput> = {}): DriftInput {
  return {
    profile: HTML5_PROFILE,
    state: INITIAL_DRIFT_STATE,
    samples: [0, 0, 0],
    target: 100,
    now: 10_000,
    baseRate: 1,
    bufferedAhead: null,
    clockFresh: true,
    manual: false,
    gated: false,
    warmupUntil: null,
    ...overrides,
  };
}

/** `n` identical drift samples. */
function samples(d: number, n = 3): number[] {
  return Array.from({ length: n }, () => d);
}

function correcting(overrides: Partial<DriftState> = {}): DriftState {
  return { ...INITIAL_DRIFT_STATE, correcting: true, ...overrides };
}

function decide(overrides: Partial<DriftInput> = {}): { decision: Correction; state: DriftState } {
  return decideCorrection(baseInput(overrides));
}

describe('profiles (§7.1)', () => {
  it('HTML5_PROFILE values', () => {
    expect(HTML5_PROFILE).toEqual({ enter: 0.4, exit: 0.15, hard: 1.5, hardCooldownMs: 3000, fineRate: true, stableMs: 0, resyncCooldownMs: 0 });
  });
  it('VK_PROFILE values', () => {
    expect(VK_PROFILE).toEqual({ enter: 0.8, exit: 0.4, hard: 2.0, hardCooldownMs: 5000, fineRate: false, stableMs: 3000, resyncCooldownMs: 60000 });
  });
  it('YT_PROFILE values', () => {
    expect(YT_PROFILE).toEqual({ enter: 1.0, exit: 0.5, hard: 2.5, hardCooldownMs: 3000, fineRate: false, stableMs: 3000, resyncCooldownMs: 60000 });
  });
  it('INITIAL_DRIFT_STATE', () => {
    expect(INITIAL_DRIFT_STATE).toEqual({ correcting: false, lastHardAt: null, lastResyncAt: null, stableSince: null, hardStamps: [], lastFineDirection: 0, fineRedFlags: 0, fineSettled: 0, seekArmed: false, reanchorCount: 0, seekLead: 0 });
  });
});

describe('gating (§7.2, §8.2, §4.5, §7.3): none + unchanged copy', () => {
  const state = correcting({ lastHardAt: 5, lastResyncAt: 7, stableSince: 9, hardStamps: [1, 2] });
  const input = baseInput({ state, samples: samples(3), target: 42, now: 10_000 });

  it.each([
    ['gated', { gated: true }],
    ['!clockFresh', { clockFresh: false }],
    ['manual', { manual: true }],
    ['warmup now < warmupUntil', { warmupUntil: 10_001 }],
  ])('%s → none, state unchanged', (_name, patch) => {
    const before = JSON.stringify(state);
    const r = decideCorrection({ ...input, ...patch });
    expect(r.decision).toEqual({ kind: 'none' });
    expect(r.state).toEqual(state);
    expect(r.state).not.toBe(state);
    expect(r.state.hardStamps).not.toBe(state.hardStamps);
    expect(JSON.stringify(state)).toBe(before); // input not mutated
  });

  it('warmupUntil === now → not warming', () => {
    // warmup boundary: assessment runs instead of returning state untouched
    const r2 = decideCorrection({ ...input, warmupUntil: 10_000, samples: samples(99) });
    expect(r2.decision.kind).not.toBe('none');
  });

  it('warmupUntil === null → not warming', () => {
    const r = decideCorrection({ ...input, warmupUntil: null });
    expect(r.decision.kind).not.toBe('none');
  });

  it('gating beats hard drift; hardStamps untouched', () => {
    const r = decideCorrection({ ...input, gated: true, samples: samples(99) });
    expect(r.decision).toEqual({ kind: 'none' });
    expect(r.state.hardStamps).toEqual([1, 2]);
  });
});

describe('median3 (§7: drift = median of last three samples)', () => {
  it('median of 3 samples, outlier rejected', () => {
    // median(0.5, 100, 0.5) = 0.5 → not hard
    const r = decide({ samples: [0.5, 100, 0.5] });
    expect(r.decision.kind).toBe('fine');
  });

  it('median of more than 3 samples uses last 3', () => {
    const r = decide({ samples: [99, 99, 99, 0.1, 0.1, 0.1] });
    expect(r.decision).toEqual({ kind: 'none' });
    expect(r.state.correcting).toBe(false);
  });

  it('median is not the mean', () => {
    // sorted [0, 0.41, 0.41] → median 0.41 > enter; mean 0.273 would not qualify
    const r = decide({ samples: [0, 0.41, 0.41] });
    expect(r.decision.kind).toBe('fine');
  });

  it('fewer than 3 samples → none, state unchanged', () => {
    const state = correcting({ stableSince: 3, hardStamps: [4] });
    for (const s of [[], [0.9], [0.9, 0.9]]) {
      const r = decide({ state, samples: s });
      expect(r.decision).toEqual({ kind: 'none' });
      expect(r.state).toEqual(state);
      expect(r.state).not.toBe(state);
    }
  });

  it('<3 samples never evaluates drift even when huge', () => {
    const r = decide({ samples: [99, 99] });
    expect(r.decision).toEqual({ kind: 'none' });
    expect(r.state.correcting).toBe(false);
  });
});

describe('hysteresis (§7.1): enter > enter, exit < exit; exactly on threshold no switch', () => {
  it('!correcting && |d| == enter → no switch', () => {
    const r = decide({ samples: samples(0.4) });
    expect(r.decision).toEqual({ kind: 'none' });
    expect(r.state.correcting).toBe(false);
  });

  it('!correcting && |d| just above enter → correcting + correction', () => {
    const r = decide({ samples: samples(0.4 + 1e-9) });
    expect(r.decision.kind).toBe('fine');
    expect(r.state.correcting).toBe(true);
  });

  it('!correcting && |d| below enter → none', () => {
    const r = decide({ samples: samples(0.399) });
    expect(r.decision).toEqual({ kind: 'none' });
    expect(r.state.correcting).toBe(false);
  });

  it('negative drift symmetric', () => {
    const r = decide({ samples: samples(-0.41) });
    expect(r.decision.kind).toBe('fine');
    expect(r.state.correcting).toBe(true);
  });

  it('correcting && |d| == exit → stays correcting', () => {
    const r = decide({ state: correcting(), samples: samples(0.15) });
    expect(r.decision).toEqual({ kind: 'none' });
    expect(r.state.correcting).toBe(true);
  });

  it('correcting && |d| < exit → correcting=false + none', () => {
    const r = decide({ state: correcting(), samples: samples(0.14) });
    expect(r.decision).toEqual({ kind: 'none' });
    expect(r.state.correcting).toBe(false);
  });

  it('hysteresis band: correcting stays, nothing emitted (exit <= |d| <= enter)', () => {
    const r = decide({ state: correcting(), samples: samples(0.3) });
    expect(r.decision).toEqual({ kind: 'none' });
    expect(r.state.correcting).toBe(true);
  });

  it('not correcting && inside band → nothing', () => {
    const r = decide({ samples: samples(0.3) });
    expect(r.decision).toEqual({ kind: 'none' });
    expect(r.state.correcting).toBe(false);
  });
});

describe('hard (§7.1): |d| >= hard + hardCooldownMs since lastHardAt', () => {
  it('|d| == hard exactly → hard', () => {
    const r = decide({ samples: samples(1.5), target: 77 });
    expect(r.decision).toEqual({ kind: 'hard', target: 77 });
    expect(r.state.lastHardAt).toBe(10_000);
    expect(r.state.correcting).toBe(true);
  });

  it('|d| just below hard → fine (not hard)', () => {
    const r = decide({ samples: samples(1.5 - 1e-9) });
    expect(r.decision.kind).toBe('fine');
  });

  it('negative drift hard symmetric', () => {
    const r = decide({ samples: samples(-2), target: 5 });
    expect(r.decision).toEqual({ kind: 'hard', target: 5 });
  });

  it('hard requires correcting path but triggers on first tick', () => {
    const r = decide({ state: INITIAL_DRIFT_STATE, samples: samples(3) });
    expect(r.decision.kind).toBe('hard');
  });

  it('hardCooldownMs not elapsed → none', () => {
    const r = decide({ state: correcting({ lastHardAt: 9_000 }), samples: samples(3), now: 10_000 });
    expect(r.decision).toEqual({ kind: 'none' });
    expect(r.state.lastHardAt).toBe(9_000);
  });

  it('hardCooldownMs boundary: now - lastHardAt == hardCooldownMs → hard', () => {
    const r = decide({ state: correcting({ lastHardAt: 7_000 }), samples: samples(3), now: 10_000 });
    expect(r.decision.kind).toBe('hard');
    expect(r.state.lastHardAt).toBe(10_000);
  });

  it('lastHardAt null → no cooldown', () => {
    const r = decide({ state: correcting({ lastHardAt: null }), samples: samples(3) });
    expect(r.decision.kind).toBe('hard');
  });

  it('VK hardCooldownMs = 5000', () => {
    const st = correcting({ lastHardAt: 6_000 });
    expect(decide({ profile: VK_PROFILE, state: st, samples: samples(3), now: 10_000 }).decision.kind).toBe('none');
    expect(decide({ profile: VK_PROFILE, state: correcting({ lastHardAt: 5_000 }), samples: samples(3), now: 10_000 }).decision.kind).toBe('resync');
  });

  it('hard updates lastHardAt to now', () => {
    const r = decide({ state: correcting({ lastHardAt: 0 }), samples: samples(3), now: 10_000 });
    expect(r.state.lastHardAt).toBe(10_000);
  });

  it('cooldown-blocked hard leaves state otherwise intact', () => {
    const st = correcting({ lastHardAt: 9_000, stableSince: 8_000, hardStamps: [8_500] });
    const r = decide({ state: st, samples: samples(3), now: 10_000 });
    expect(r.state.lastHardAt).toBe(9_000);
    expect(r.state.hardStamps).toEqual([8_500]);
  });
});

describe('post-seek re-anchor (§7.2): до двух повторных seek после hard', () => {
  it('(а) HTML5 hard взводит seekArmed без сдвига цели; VK/YT дают resync и не взводят', () => {
    const hard = decide({ samples: samples(2), target: 77, bufferedAhead: 10 });
    expect(hard.decision).toEqual({ kind: 'hard', target: 77 });
    expect(hard.state.seekArmed).toBe(true);
    expect(hard.state.reanchorCount).toBe(0);
    expect(hard.state.seekLead).toBe(0);

    for (const profile of [VK_PROFILE, YT_PROFILE]) {
      const r = decide({ profile, samples: samples(3), target: 77, bufferedAhead: 10 });
      expect(r.decision).toEqual({ kind: 'resync', reason: 'hard' });
      expect(r.state.seekArmed).toBe(false);
      expect(r.state.reanchorCount).toBe(0);
    }
  });

  it('(б) reanchor при 0.1 < |d| < hard и покрытом буфером; границы не проходят', () => {
    const armed = correcting({ seekArmed: true });
    const narrow: DriftProfile = { ...HTML5_PROFILE, enter: 0.09, exit: 0.05 };
    const low = decide({ profile: narrow, state: armed, samples: samples(-0.1), bufferedAhead: 10 });
    expect(low.decision).toEqual({ kind: 'fine', rate: 1.05 });
    expect(low.state.reanchorCount).toBe(0);
    expect(low.state.seekArmed).toBe(true);

    const covered = decide({ state: armed, samples: samples(-0.5), target: 77, bufferedAhead: 0.5 });
    expect(covered.decision).toEqual({ kind: 'reanchor', target: 77.25, lead: 0.25 });
    expect(covered.state.reanchorCount).toBe(1);
    expect(covered.state.seekLead).toBe(0.25);

    const short = decide({ state: armed, samples: samples(-0.5), bufferedAhead: 0.499 });
    expect(short.decision).toEqual({ kind: 'fine', rate: 1.25 });
    expect(short.state.reanchorCount).toBe(0);

    const atHard = decide({ state: armed, samples: samples(1.5), bufferedAhead: 10 });
    expect(atHard.decision).toEqual({ kind: 'hard', target: 100 });
  });

  it('(в) bufferedAhead === null блокирует reanchor', () => {
    const r = decide({ state: correcting({ seekArmed: true }), samples: samples(-0.5), bufferedAhead: null });
    expect(r.decision).toEqual({ kind: 'fine', rate: 1.25 });
    expect(r.state.reanchorCount).toBe(0);
    expect(r.state.seekArmed).toBe(true);
  });

  it('(г) EMA lead из измеренной ошибки; перелёт lead не меняет', () => {
    const behind = decide({ state: correcting({ seekArmed: true }), samples: samples(-0.2), target: 100, bufferedAhead: 10 });
    expect(behind.decision).toEqual({ kind: 'reanchor', target: 100.1, lead: 0.1 });
    expect(behind.state.seekLead).toBe(0.1);

    const ahead = decide({ state: correcting({ seekArmed: true, seekLead: 0.1 }), samples: samples(0.2), target: 100, bufferedAhead: 10 });
    expect(ahead.decision).toEqual({ kind: 'reanchor', target: 100.1, lead: 0.1 });
    expect(ahead.state.seekLead).toBe(0.1);

    const partial = decide({ state: correcting({ seekArmed: true, reanchorCount: 0, seekLead: 0.3 }), samples: samples(0.2), target: 100, bufferedAhead: 10 });
    expect(partial.decision).toMatchObject({ kind: 'reanchor', target: 100.2 });
    expect((partial.decision as Extract<Correction, { kind: 'reanchor' }>).lead).toBeCloseTo(0.2, 10);
    expect(partial.state.seekLead).toBeCloseTo(0.2, 10);
    expect(partial.state.reanchorCount).toBe(1);

    const outOfRange = decide({ state: correcting({ seekArmed: true, seekLead: 0.8 }), samples: samples(-0.3), target: 100, bufferedAhead: 10 });
    expect(outOfRange.decision).toEqual({ kind: 'reanchor', target: 100.8, lead: 0.8 });
  });

  it('(д) не более двух reanchor; третий тик падает в обычную fine-коррекцию', () => {
    const first = decide({ state: correcting({ seekArmed: true }), samples: samples(-0.5), bufferedAhead: 10 });
    expect(first.decision).toEqual({ kind: 'reanchor', target: 100.25, lead: 0.25 });

    const second = decide({ state: first.state, samples: samples(-0.5), bufferedAhead: 10 });
    expect(second.decision).toEqual({ kind: 'reanchor', target: 100.5, lead: 0.5 });
    expect(second.state.reanchorCount).toBe(2);

    const third = decide({ state: second.state, samples: samples(-0.5), bufferedAhead: 10 });
    expect(third.decision).toEqual({ kind: 'fine', rate: 1.25 });
    expect(third.state.reanchorCount).toBe(2);
    expect(third.state.seekLead).toBe(0.5);
  });

  it('(е) стабилизация сбрасывает seekArmed и счётчик, но сохраняет lead', () => {
    const r = decide({ state: correcting({ seekArmed: true, reanchorCount: 1, seekLead: 0.3 }), samples: samples(0.05), bufferedAhead: 10 });
    expect(r.decision).toEqual({ kind: 'none' });
    expect(r.state.seekArmed).toBe(false);
    expect(r.state.reanchorCount).toBe(0);
    expect(r.state.seekLead).toBe(0.3);
    expect(r.state.correcting).toBe(false);
  });
});

describe('fineRate (§7.1/§7.2): enter < |d| < hard → rate × (1 ± 0.05/0.25), clamp [0.5, 2]', () => {
  it('positive drift → slow down: rate = baseRate × 0.75', () => {
    const r = decide({ samples: samples(0.5), baseRate: 1 });
    expect(r.decision).toEqual({ kind: 'fine', rate: 0.75 });
  });

  it('negative drift → speed up: rate = baseRate × 1.25', () => {
    const r = decide({ samples: samples(-0.5), baseRate: 1 });
    expect(r.decision).toEqual({ kind: 'fine', rate: 1.25 });
  });

  it('sign taken from drift d, not abs', () => {
    const pos = decide({ samples: samples(0.8) }).decision;
    const neg = decide({ samples: samples(-0.8) }).decision;
    expect(pos).toEqual({ kind: 'fine', rate: 0.75 });
    expect(neg).toEqual({ kind: 'fine', rate: 1.25 });
  });

  it('baseRate respected', () => {
    expect(decide({ samples: samples(0.5), baseRate: 2 }).decision).toEqual({ kind: 'fine', rate: 1.5 });
    expect(decide({ samples: samples(-0.5), baseRate: 0.5 }).decision).toEqual({ kind: 'fine', rate: 0.625 });
  });

  it('clamp upper bound 2', () => {
    expect(decide({ samples: samples(-0.5), baseRate: 100 }).decision).toEqual({ kind: 'fine', rate: 2 });
    expect(decide({ samples: samples(0.5), baseRate: 100 }).decision).toEqual({ kind: 'fine', rate: 2 });
  });

  it('clamp lower bound 0.5', () => {
    expect(decide({ samples: samples(0.5), baseRate: 0.01 }).decision).toEqual({ kind: 'fine', rate: 0.5 });
    expect(decide({ samples: samples(-0.5), baseRate: 0.01 }).decision).toEqual({ kind: 'fine', rate: 0.5 });
    expect(decide({ samples: samples(0.5), baseRate: 0.4 }).decision).toEqual({ kind: 'fine', rate: 0.5 }); // 0.3 → 0.5
  });

  it('fine only between enter and hard, not at hard', () => {
    expect(decide({ samples: samples(1.499) }).decision.kind).toBe('fine');
    expect(decide({ samples: samples(1.5) }).decision.kind).toBe('hard');
    expect(decide({ samples: samples(0.4) }).decision.kind).toBe('none');
  });

  it('fine requires correcting; repeated ticks keep emitting fine', () => {
    let state = INITIAL_DRIFT_STATE;
    const r1 = decide({ state, samples: samples(0.5) });
    state = r1.state;
    const r2 = decide({ state, samples: samples(0.5), now: 10_500 });
    expect(r2.decision).toEqual({ kind: 'fine', rate: 0.75 });
    expect(r2.state.correcting).toBe(true);
  });

  it('stableSince never set for fineRate profile', () => {
    const r = decide({ samples: samples(0.5) });
    expect(r.state.stableSince).toBeNull();
  });
});

describe('anti-oscillation fineRate (§7.2): step threshold 0.15 → 0.5', () => {
  const bandProfile: DriftProfile = { ...HTML5_PROFILE, enter: 0.25, exit: 0.1 };

  it('(а) first correction above 0.15 uses 0.25 step; at the boundary uses 0.05', () => {
    const slow = decide({ state: correcting(), samples: samples(0.5), baseRate: 1 });
    expect(slow.decision).toEqual({ kind: 'fine', rate: 0.75 });
    expect(slow.state.lastFineDirection).toBe(-1);
    expect(slow.state.fineRedFlags).toBe(0);

    const fast = decide({ state: correcting(), samples: samples(-0.5), baseRate: 1 });
    expect(fast.decision).toEqual({ kind: 'fine', rate: 1.25 });
    expect(fast.state.lastFineDirection).toBe(1);

    const narrow: DriftProfile = { ...HTML5_PROFILE, enter: 0.1, exit: 0.05 };
    expect(decide({ profile: narrow, state: correcting(), samples: samples(0.15), baseRate: 1 }).decision).toEqual({ kind: 'fine', rate: 0.95 });
    expect(decide({ profile: narrow, state: correcting(), samples: samples(0.1500001), baseRate: 1 }).decision).toEqual({ kind: 'fine', rate: 0.75 });
  });

  it('(б) direction flip without settled cycles raises fineRedFlags to 2: |d|=0.3 → 0.05, |d|=0.6 → 0.25', () => {
    const flipped = decide({ profile: bandProfile, state: correcting({ lastFineDirection: -1 }), samples: samples(-0.6), baseRate: 1 });
    expect(flipped.decision).toEqual({ kind: 'fine', rate: 1.25 });
    expect(flipped.state.fineRedFlags).toBe(2);
    expect(flipped.state.lastFineDirection).toBe(1);
    expect(flipped.state.fineSettled).toBe(0);

    const small = decide({ profile: bandProfile, state: flipped.state, samples: samples(0.3), baseRate: 1 });
    expect(small.decision).toEqual({ kind: 'fine', rate: 0.95 });
    expect(small.state.fineRedFlags).toBe(4);

    const large = decide({ profile: bandProfile, state: flipped.state, samples: samples(0.6), baseRate: 1 });
    expect(large.decision).toEqual({ kind: 'fine', rate: 0.75 });
    expect(large.state.fineRedFlags).toBe(4);
  });

  it('(б) one settled cycle gives a single red flag; threshold stays 0.15', () => {
    const flipped = decide({ profile: bandProfile, state: correcting({ lastFineDirection: -1, fineSettled: 1 }), samples: samples(-0.6), baseRate: 1 });
    expect(flipped.state.fineRedFlags).toBe(1);
    const sameDirection = decide({ profile: bandProfile, state: { ...flipped.state, lastFineDirection: -1 }, samples: samples(0.3), baseRate: 1 });
    expect(sameDirection.decision).toEqual({ kind: 'fine', rate: 0.75 });
    expect(sameDirection.state.fineRedFlags).toBe(1);
  });

  it('(в) two quiet cycles settle and protect the next flip from a red flag', () => {
    const quiet1 = decide({ profile: bandProfile, state: correcting({ lastFineDirection: -1 }), samples: samples(0.05) });
    expect(quiet1.decision).toEqual({ kind: 'none' });
    expect(quiet1.state.fineSettled).toBe(1);

    const quiet2 = decide({ profile: bandProfile, state: quiet1.state, samples: samples(0.05) });
    expect(quiet2.state.fineSettled).toBe(2);

    const flip = decide({ profile: bandProfile, state: quiet2.state, samples: samples(-0.6), baseRate: 1 });
    expect(flip.state.fineRedFlags).toBe(0);
    expect(flip.decision).toEqual({ kind: 'fine', rate: 1.25 });
  });

  it('(г) pure reducer: new fields preserved on skip, copied and reset on fine', () => {
    const state: DriftState = Object.freeze({
      ...correcting(),
      hardStamps: Object.freeze([1_000]),
      lastFineDirection: -1,
      fineRedFlags: 3,
      fineSettled: 2,
    });

    const r = decide({ state, samples: samples(0.6), baseRate: 1 });
    expect(r.decision).toEqual({ kind: 'fine', rate: 0.75 });
    expect(r.state).not.toBe(state);
    expect(r.state.lastFineDirection).toBe(-1);
    expect(r.state.fineRedFlags).toBe(3);
    expect(r.state.fineSettled).toBe(0);
    expect(state.lastFineDirection).toBe(-1);
    expect(state.fineRedFlags).toBe(3);
    expect(state.fineSettled).toBe(2);

    const skipped = decide({ state, samples: samples(0.6), gated: true });
    expect(skipped.state).toEqual(state);
    expect(skipped.state).not.toBe(state);
    expect(skipped.state.seekArmed).toBe(state.seekArmed);
    expect(skipped.state.reanchorCount).toBe(state.reanchorCount);
    expect(skipped.state.seekLead).toBe(state.seekLead);
    expect(skipped.decision).toEqual({ kind: 'none' });
  });

  it('clamp to the same rate → none, but fine state advances', () => {
    const slow = decide({ state: correcting(), samples: samples(0.5), baseRate: 0.5 });
    expect(slow.decision).toEqual({ kind: 'none' });
    expect(slow.state.lastFineDirection).toBe(-1);
    expect(slow.state.correcting).toBe(true);

    const fast = decide({ state: correcting(), samples: samples(-0.5), baseRate: 2 });
    expect(fast.decision).toEqual({ kind: 'none' });
    expect(fast.state.lastFineDirection).toBe(1);
  });
});

describe('!fineRate stable → resync{stable} (§7.2): sustained > stableMs + resyncCooldownMs', () => {
  const VK = VK_PROFILE;

  it('first in-band tick starts stableSince, no resync yet', () => {
    const r = decide({ profile: VK, samples: samples(1), now: 10_000 });
    expect(r.decision).toEqual({ kind: 'none' });
    expect(r.state.stableSince).toBe(10_000);
    expect(r.state.correcting).toBe(true);
  });

  it('no correction inside band before stableMs', () => {
    const r = decide({ profile: VK, state: correcting({ stableSince: 8_000 }), samples: samples(1), now: 10_000 });
    expect(r.decision).toEqual({ kind: 'none' });
    expect(r.state.stableSince).toBe(8_000);
  });

  it('stableMs boundary: now - stableSince == stableMs → not yet (strictly >)', () => {
    const r = decide({ profile: VK, state: correcting({ stableSince: 7_000 }), samples: samples(1), now: 10_000 });
    expect(r.decision).toEqual({ kind: 'none' });
  });

  it('sustained > stableMs → resync{stable}, lastResyncAt=now, stableSince reset', () => {
    const r = decide({ profile: VK, state: correcting({ stableSince: 6_999 }), samples: samples(1), now: 10_000 });
    expect(r.decision).toEqual({ kind: 'resync', reason: 'stable' });
    expect(r.state.lastResyncAt).toBe(10_000);
    expect(r.state.stableSince).toBeNull();
  });

  it('works across a chained call sequence (real ticks)', () => {
    let state = INITIAL_DRIFT_STATE;
    let now = 10_000;
    // t=10000 in-band start
    let r = decide({ profile: VK, state, samples: samples(1), now });
    expect(r.decision.kind).toBe('none');
    state = r.state;
    // t=11500 still in band, not > 3000
    r = decide({ profile: VK, state, samples: samples(1), now: 11_500 });
    expect(r.decision.kind).toBe('none');
    state = r.state;
    // t=13001 > 3000 sustained
    r = decide({ profile: VK, state, samples: samples(1), now: 13_001 });
    expect(r.decision).toEqual({ kind: 'resync', reason: 'stable' });
    expect(r.state.lastResyncAt).toBe(13_001);
    expect(r.state.stableSince).toBeNull();
  });

  it('stableSince reset when |d| <= enter; exceedance must be consecutive', () => {
    let state = correcting({ stableSince: 9_000 });
    // tick with |d| == enter → reset
    let r = decide({ profile: VK, state, samples: samples(0.8), now: 9_500 });
    expect(r.state.stableSince).toBeNull();
    state = r.state;
    // re-enter band → stableSince restarts at now
    r = decide({ profile: VK, state, samples: samples(1), now: 9_600 });
    expect(r.state.stableSince).toBe(9_600);
    // a later tick measures from restart
    r = decide({ profile: VK, state: r.state, samples: samples(1), now: 12_000 });
    expect(r.decision.kind).toBe('none'); // 2400 < 3000
  });

  it('stableSince reset when drifting into hysteresis band', () => {
    const r = decide({ profile: VK, state: correcting({ stableSince: 9_000 }), samples: samples(0.5), now: 9_500 });
    expect(r.state.stableSince).toBeNull();
    expect(r.state.correcting).toBe(true); // hysteresis exit only at |d| < exit
  });

  it('resyncCooldownMs: blocked while now - lastResyncAt < resyncCooldownMs', () => {
    const st = correcting({ stableSince: 6_000, lastResyncAt: 9_500 });
    const r = decide({ profile: VK, state: st, samples: samples(1), now: 10_000 });
    expect(r.decision).toEqual({ kind: 'none' }); // 500 < 60000
    // stableSince kept; resync once cooldown passes
    const r2 = decide({ profile: VK, state: r.state, samples: samples(1), now: 70_000 });
    expect(r2.decision).toEqual({ kind: 'resync', reason: 'stable' });
  });

  it('resyncCooldownMs boundary: now - lastResyncAt == resyncCooldownMs → allowed', () => {
    const st = correcting({ stableSince: 1_000, lastResyncAt: 40_000 });
    const r = decide({ profile: VK, state: st, samples: samples(1), now: 100_000 });
    expect(r.decision).toEqual({ kind: 'resync', reason: 'stable' });
  });

  it('resync does not require correcting flag from state (sets it)', () => {
    const r = decide({ profile: VK, samples: samples(1), now: 10_000 });
    expect(r.state.correcting).toBe(true);
  });

  it('!fineRate hard → resync{hard}, not fine', () => {
    const r = decide({ profile: VK, samples: samples(3), target: 50 });
    expect(r.decision).toEqual({ kind: 'resync', reason: 'hard' });
    expect(r.state.lastResyncAt).toBe(10_000);
    expect(r.state.lastHardAt).toBe(10_000);
  });

  it('YT profile !fineRate', () => {
    expect(decide({ profile: YT_PROFILE, samples: samples(1.2) }).decision).toEqual({ kind: 'none' }); // in band, no fine
    expect(decide({ profile: YT_PROFILE, samples: samples(3) }).decision).toEqual({ kind: 'resync', reason: 'hard' });
  });

  it('stableSince not reset by hard tick itself; reset when |d| <= enter or resync stable', () => {
    const r = decide({ profile: VK, state: correcting({ stableSince: 9_000 }), samples: samples(3), now: 10_000 });
    expect(r.decision.kind).not.toBe('none');
    // back inside band afterwards with |d| <= enter resets
    const back = decide({ profile: VK, state: r.state, samples: samples(0.8), now: 10_500 });
    expect(back.state.stableSince).toBeNull();
  });
});

describe('stalled (§7.2): 3 hard events in (now − 30000, now]', () => {
  it('two prior hard stamps in window + current hard → stalled instead of hard', () => {
    const st = correcting({ lastHardAt: 1_000, hardStamps: [5_000, 8_000] });
    const r = decide({ state: correcting({ lastHardAt: 1_000, hardStamps: [5_000, 8_000] }), samples: samples(3), now: 10_000 });
    expect(r.decision).toEqual({ kind: 'stalled' });
    expect(r.state.hardStamps).toEqual([5_000, 8_000, 10_000]);
    expect(st.hardStamps).toEqual([5_000, 8_000]); // input not mutated
  });

  it('stalled instead of resync{hard} for !fineRate', () => {
    const st = correcting({ lastHardAt: 1_000, hardStamps: [5_000, 8_000] });
    const r = decide({ profile: VK_PROFILE, state: st, samples: samples(3), now: 10_000 });
    expect(r.decision).toEqual({ kind: 'stalled' });
  });

  it('window lower bound exclusive: stamp at now − 30000 does not count', () => {
    const st = correcting({ lastHardAt: 1_000, hardStamps: [-20_000, 8_000] }); // -20000 + 30000 = 10000 boundary → outside
    const r = decide({ state: st, samples: samples(3), now: 10_000 });
    // stamps in window: 8000 + current = 2 → hard, not stalled; stale stamp dropped
    expect(r.decision.kind).toBe('hard');
    expect(r.state.hardStamps).toEqual([8_000, 10_000]);
  });

  it('stamp at now − 29999 counts', () => {
    const st = correcting({ lastHardAt: 1_000, hardStamps: [-19_999, 8_000] });
    const r = decide({ state: st, samples: samples(3), now: 10_000 });
    expect(r.decision).toEqual({ kind: 'stalled' });
  });

  it('future stamps do not count', () => {
    const st = correcting({ lastHardAt: 1_000, hardStamps: [11_000, 8_000, 9_000] });
    // in-window: 8000, 9000 + current = 3 → stalled, future dropped
    const r = decide({ state: st, samples: samples(3), now: 10_000 });
    expect(r.decision).toEqual({ kind: 'stalled' });
    expect(r.state.hardStamps).not.toContain(11_000);
  });

  it('only one prior in-window stamp → hard (2 total)', () => {
    const st = correcting({ lastHardAt: 1_000, hardStamps: [8_000] });
    const r = decide({ state: st, samples: samples(3), now: 10_000 });
    expect(r.decision.kind).toBe('hard');
  });

  it('three hard events over time → stalled on third', () => {
    let state = INITIAL_DRIFT_STATE;
    let r = decide({ state, samples: samples(3), now: 10_000 });
    expect(r.decision.kind).toBe('hard');
    state = r.state;
    // cooldown 3000 → second at +3000
    r = decide({ state, samples: samples(3), now: 13_000 });
    expect(r.decision.kind).toBe('hard');
    state = r.state;
    // third at +6000 within 30 s
    r = decide({ state, samples: samples(3), now: 16_000 });
    expect(r.decision).toEqual({ kind: 'stalled' });
    expect(r.state.hardStamps).toEqual([10_000, 13_000, 16_000]);
  });

  it('cooldown-blocked hard does not count toward stalled', () => {
    const st = correcting({ lastHardAt: 9_500, hardStamps: [5_000, 8_000] });
    const r = decide({ state: st, samples: samples(3), now: 10_000 });
    expect(r.decision).toEqual({ kind: 'none' }); // cooldown blocks → no 3rd event
    expect(r.state.hardStamps).toEqual([5_000, 8_000]);
  });
});

describe('correction mode per profile (fineRate flag)', () => {
  it('HTML5 fineRate=true; VK/YT fineRate=false', () => {
    expect(HTML5_PROFILE.fineRate).toBe(true);
    expect(VK_PROFILE.fineRate).toBe(false);
    expect(YT_PROFILE.fineRate).toBe(false);
  });
});

describe('purity (§0.2): input not mutated, output fresh, deterministic', () => {
  const state: DriftState = {
    correcting: true,
    lastHardAt: 1_000,
    lastResyncAt: 2_000,
    stableSince: 3_000,
    hardStamps: Object.freeze([4_000, 5_000]),
    lastFineDirection: 1,
    fineRedFlags: 1,
    fineSettled: 1,
    seekArmed: true,
    reanchorCount: 1,
    seekLead: 0.3,
  };

  it('never mutates input state or samples', () => {
    const samplesArr = Object.freeze([1, 1.1, 0.9]);
    const snapshot = JSON.stringify(state);
    const input = baseInput({ profile: VK_PROFILE, state, samples: samplesArr, now: 10_000 });
    const r = decideCorrection(input);
    expect(JSON.stringify(state)).toBe(snapshot);
    expect([...samplesArr]).toEqual([1, 1.1, 0.9]);
    expect(r.state).not.toBe(state);
    expect(r.state.hardStamps).not.toBe(state.hardStamps);
    expect(r.state.seekArmed).toBe(true);
    expect(r.state.reanchorCount).toBe(1);
    expect(r.state.seekLead).toBe(0.3);
    expect(state.seekArmed).toBe(true);
    expect(state.reanchorCount).toBe(1);
    expect(state.seekLead).toBe(0.3);
  });

  it('returned state is a new object; hardStamps a new array', () => {
    const r = decide({ state, samples: samples(0) });
    expect(r.state).not.toBe(state);
    expect(r.state.hardStamps).not.toBe(state.hardStamps);
    expect(r.state.hardStamps).toEqual(state.hardStamps);
  });

  it('no mutation when <3 samples or gated', () => {
    const snapshot = JSON.stringify(state);
    decideCorrection(baseInput({ state, samples: [1, 1] }));
    decideCorrection(baseInput({ state, samples: samples(9), gated: true }));
    decideCorrection(baseInput({ state, samples: samples(9), manual: true }));
    expect(JSON.stringify(state)).toBe(snapshot);
  });

  it('deterministic: same input → same output', () => {
    const input = baseInput({ profile: VK_PROFILE, state, samples: [1, 1.2, 0.9, 1.1], now: 10_000 });
    const a = decideCorrection(input);
    const b = decideCorrection(input);
    expect(a).toEqual(b);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it('does not mutate nested profile', () => {
    const profile: DriftProfile = { ...VK_PROFILE };
    const snapshot = JSON.stringify(profile);
    decideCorrection(baseInput({ profile, samples: samples(3) }));
    expect(JSON.stringify(profile)).toBe(snapshot);
  });

  it('works with a custom profile', () => {
    const profile: DriftProfile = { enter: 0.1, exit: 0.05, hard: 0.5, hardCooldownMs: 0, fineRate: true, stableMs: 0, resyncCooldownMs: 0 };
    const r = decideCorrection(baseInput({ profile, samples: samples(0.2) }));
    expect(r.decision).toEqual({ kind: 'fine', rate: 0.75 });
  });
});
