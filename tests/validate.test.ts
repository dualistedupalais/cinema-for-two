import { describe, expect, it } from 'vitest';
import { isClientMessage } from '../src/shared/validate';

const base = { cmdId: 'c1', baseUserSeq: 0, epoch: 0 };

describe('isClientMessage (§14)', () => {
  it('accepts every known human command with valid fields', () => {
    expect(isClientMessage({ type: 'cmd.play', ...base })).toBe(true);
    expect(isClientMessage({ type: 'cmd.seek', ...base, pos: 12.5 })).toBe(true);
    expect(isClientMessage({ type: 'cmd.rate', ...base, rate: 1.25 })).toBe(true);
    expect(isClientMessage({ type: 'cmd.resync', ...base })).toBe(true);
  });

  it('rejects unknown types so they cannot bump userSeq', () => {
    expect(isClientMessage({ ...base, type: 'cmd.evil' })).toBe(false);
    expect(isClientMessage({ type: 'nonsense', cmdId: 'c1', baseUserSeq: 0, epoch: 0 })).toBe(false);
    expect(isClientMessage(null)).toBe(false);
  });

  it('rejects bad command fields', () => {
    expect(isClientMessage({ type: 'cmd.seek', ...base, pos: Number.NaN })).toBe(false);
    expect(isClientMessage({ type: 'cmd.rate', ...base, rate: 0 })).toBe(false);
    expect(isClientMessage({ type: 'cmd.play', cmdId: '', baseUserSeq: 0, epoch: 0 })).toBe(false);
  });

  it('validates social messages', () => {
    expect(isClientMessage({ type: 'chat', text: 'привет', pos: 42 })).toBe(true);
    expect(isClientMessage({ type: 'chat', text: '' })).toBe(false);
    expect(isClientMessage({ type: 'react', emoji: '😂', pos: 10, kind: 'pulse' })).toBe(true);
    expect(isClientMessage({ type: 'react', emoji: 'x'.repeat(100), pos: 10 })).toBe(false);
    expect(isClientMessage({ type: 'hold', emoji: '☕', until: 123 })).toBe(true);
    expect(isClientMessage({ type: 'hold', emoji: '☕', until: 'later' })).toBe(false);
    expect(isClientMessage({ type: 'proposal', action: 'seek', pos: 30 })).toBe(true);
    expect(isClientMessage({ type: 'proposal', action: 'kick', pos: 30 })).toBe(false);
  });

  it('validates report and progress state', () => {
    const report = {
      type: 'report', mediaId: 'yt:1', epoch: 0, state: 'playing',
      pos: 1, rate: 1, rtt: 20, ended: false, adSuspect: false,
    };
    expect(isClientMessage(report)).toBe(true);
    expect(isClientMessage({ ...report, state: 'unknown' })).toBe(false);
    expect(isClientMessage({ ...report, pos: '1' })).toBe(false);
    expect(isClientMessage({ type: 'progress', pos: 1, duration: -1 })).toBe(false);
    expect(isClientMessage({ type: 'rating', emoji: '😍' })).toBe(true);
    expect(isClientMessage({ type: 'rating', emoji: '🔥' })).toBe(true); // server treats it as skip
    expect(isClientMessage({ type: 'rating', emoji: 42 })).toBe(false);
  });
});
