import { describe, expect, it } from 'vitest';
import { pruneExpectations, type LedgerEntry } from '../src/client/sync/ledger';
import { SYSTEM_PAUSE_WINDOW_MS } from '../src/client/sync/systemEvents';
import { isAdOver, isAdPause, type VkAdInput } from '../src/client/player/vkAds';

const AT = 10_000;
const SYSTEM_AT = 30_000;

function input(partial: Partial<VkAdInput> = {}): VkAdInput {
  return {
    at: partial.at === undefined ? AT : partial.at,
    now: partial.now === undefined ? AT : partial.now,
    ledger: partial.ledger === undefined ? [] : partial.ledger,
    lastSystemEventAt:
      partial.lastSystemEventAt === undefined ? null : partial.lastSystemEventAt,
    shieldRaised: partial.shieldRaised === undefined ? false : partial.shieldRaised,
  };
}

function entry(at: number, kind: LedgerEntry['kind'] = 'play'): LedgerEntry {
  return { at, kind };
}

describe('isAdPause (§9.3, §3.2)', () => {
  it('detects an unexpected pause with no shield, no ledger and no system event', () => {
    expect(isAdPause(input())).toBe(true);
  });

  it('returns false while any shield gate is raised', () => {
    expect(isAdPause(input({ shieldRaised: true }))).toBe(false);
    expect(isAdPause(input({ shieldRaised: true, at: AT + 60_000, now: AT + 60_000 }))).toBe(false);
  });

  it('returns false while a ledger expectation is pending (at <= now)', () => {
    for (const at of [AT - 1, AT]) {
      for (const kind of ['play', 'pause', 'seek', 'rate', 'load', 'resync'] as const) {
        expect(isAdPause(input({ ledger: [entry(at, kind)] }))).toBe(false);
      }
    }
  });

  it('does not treat a future ledger entry as pending', () => {
    expect(isAdPause(input({ now: AT - 1, ledger: [entry(AT, 'load')] }))).toBe(true);
  });

  it('uses hasPending: an unpruned old entry still blocks, a pruned one does not', () => {
    const oldLedger = [entry(AT - 100_000, 'seek')];
    expect(isAdPause(input({ ledger: oldLedger }))).toBe(false);
    const pruned = pruneExpectations(oldLedger, AT, 300);
    expect(pruned).toEqual([]);
    expect(isAdPause(input({ ledger: pruned }))).toBe(true);
  });

  it('returns false inside the inclusive ±1500 ms system-event window', () => {
    const cases: ReadonlyArray<readonly [number, boolean]> = [
      [SYSTEM_AT - SYSTEM_PAUSE_WINDOW_MS - 1, true],
      [SYSTEM_AT - SYSTEM_PAUSE_WINDOW_MS, false],
      [SYSTEM_AT - SYSTEM_PAUSE_WINDOW_MS + 1, false],
      [SYSTEM_AT, false],
      [SYSTEM_AT + SYSTEM_PAUSE_WINDOW_MS - 1, false],
      [SYSTEM_AT + SYSTEM_PAUSE_WINDOW_MS, false],
      [SYSTEM_AT + SYSTEM_PAUSE_WINDOW_MS + 1, true],
    ];
    for (const [at, expected] of cases) {
      expect(isAdPause(input({ at, now: at, lastSystemEventAt: SYSTEM_AT }))).toBe(expected);
    }
  });

  it('checks the system-event window by at, not by now', () => {
    expect(
      isAdPause(input({ at: SYSTEM_AT, now: SYSTEM_AT + 60_000, lastSystemEventAt: SYSTEM_AT })),
    ).toBe(false);
    expect(
      isAdPause(
        input({ at: SYSTEM_AT + SYSTEM_PAUSE_WINDOW_MS, now: SYSTEM_AT, lastSystemEventAt: SYSTEM_AT }),
      ),
    ).toBe(false);
    expect(
      isAdPause(
        input({ at: SYSTEM_AT + SYSTEM_PAUSE_WINDOW_MS + 1, now: SYSTEM_AT, lastSystemEventAt: SYSTEM_AT }),
      ),
    ).toBe(true);
  });

  it('a null lastSystemEventAt means no system window', () => {
    expect(isAdPause(input({ lastSystemEventAt: null }))).toBe(true);
  });

  it('any single suppression reason is enough', () => {
    expect(
      isAdPause(
        input({
          ledger: [entry(AT, 'pause')],
          lastSystemEventAt: SYSTEM_AT,
          shieldRaised: true,
        }),
      ),
    ).toBe(false);
  });

  it('does not mutate the input or the ledger, even when frozen', () => {
    const ledger: LedgerEntry[] = [entry(AT - 5, 'play')];
    Object.freeze(ledger[0]);
    Object.freeze(ledger);
    const frozen = Object.freeze(input({ ledger }));
    const before = {
      at: frozen.at,
      now: frozen.now,
      ledger: [{ at: ledger[0].at, kind: ledger[0].kind }],
      lastSystemEventAt: frozen.lastSystemEventAt,
      shieldRaised: frozen.shieldRaised,
    };

    expect(isAdPause(frozen)).toBe(false);
    expect(frozen).toEqual(before);
    expect(ledger).toEqual(before.ledger);
  });

  it('is deterministic for repeated calls', () => {
    const args = input({ at: AT, now: AT + 5, ledger: [], lastSystemEventAt: null });
    expect(isAdPause(args)).toBe(isAdPause(args));
  });
});

describe('isAdOver (§9.3)', () => {
  it('ends the ad with an empty ledger', () => {
    expect(isAdOver([], AT)).toBe(true);
  });

  it('does not end the ad while an expectation is pending at <= now', () => {
    expect(isAdOver([entry(AT, 'resync')], AT)).toBe(false);
    expect(isAdOver([entry(AT - 1, 'play')], AT)).toBe(false);
    expect(isAdOver([entry(AT - 10_000, 'seek'), entry(AT, 'pause')], AT)).toBe(false);
  });

  it('ends the ad when all ledger entries are in the future', () => {
    expect(isAdOver([entry(AT + 1, 'play')], AT)).toBe(true);
    expect(isAdOver([entry(AT + 5, 'play'), entry(AT + 10, 'seek')], AT)).toBe(true);
  });

  it('mirrors hasPending for an unpruned stale entry', () => {
    const ledger = [entry(AT - 100_000, 'load')];
    expect(isAdOver(ledger, AT)).toBe(false);
    expect(isAdOver(pruneExpectations(ledger, AT, 300), AT)).toBe(true);
  });

  it('does not mutate the ledger, even when frozen', () => {
    const ledger: LedgerEntry[] = [entry(AT, 'pause'), entry(AT + 1, 'play')];
    ledger.forEach((e) => Object.freeze(e));
    Object.freeze(ledger);
    const before = ledger.map((e) => ({ ...e }));

    expect(isAdOver(ledger, AT)).toBe(false);
    expect(ledger).toEqual(before);
  });
});
