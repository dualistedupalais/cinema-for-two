import { describe, expect, it } from 'vitest';
import {
	ECHO_WINDOW_MS,
	SEEK_ECHO_TOLERANCE_SEC,
	SEEK_ECHO_WINDOW_MS
} from '../protocol/constants';
import { FAKE_PLAYER_CAPABILITIES } from '../testing/fake-player';
import { FakeClock } from '../testing/fake-clock';
import { EchoGuard, seekEchoToleranceFor } from './echo-guard';

function makeGuard(clock: FakeClock, seekToleranceSec = SEEK_ECHO_TOLERANCE_SEC): EchoGuard {
	return new EchoGuard(clock, seekToleranceSec);
}

describe('EchoGuard', () => {
	it('matches one expectation per event inside ECHO_WINDOW_MS', () => {
		const clock = new FakeClock();
		const guard = makeGuard(clock);
		guard.register('seeked');
		guard.register('seeked');
		expect(guard.consume('seeked')).toBe(true);
		expect(guard.consume('seeked')).toBe(true);
		expect(guard.consume('seeked')).toBe(false);
	});

	it('distinguishes event kinds and expires expectations', () => {
		const clock = new FakeClock();
		const guard = makeGuard(clock);
		guard.register('play');
		expect(guard.consume('pause')).toBe(false);
		expect(guard.consume('play')).toBe(true);

		guard.register('pause');
		clock.advance(ECHO_WINDOW_MS);
		expect(guard.consume('pause')).toBe(false); // boundary expiry pruned
	});

	it('matches a seek confirmation by position even after the play/pause window', () => {
		const clock = new FakeClock();
		const guard = makeGuard(clock);
		guard.registerSeek(80);
		// A whole-second player reports the target rounded, and slowly.
		clock.advance(ECHO_WINDOW_MS + 2000);
		expect(guard.consumeSeek(79)).toBe(true);
		expect(guard.consumeSeek(80)).toBe(false);
	});

	it('keeps a seek that is not ours', () => {
		const clock = new FakeClock();
		const guard = makeGuard(clock);
		guard.registerSeek(80);
		expect(guard.consumeSeek(80 + SEEK_ECHO_TOLERANCE_SEC + 5)).toBe(false);
		expect(guard.consumeSeek(80)).toBe(true);
	});

	it('a narrow tolerance keeps a near user seek from being eaten as echo', () => {
		const clock = new FakeClock();
		const guard = makeGuard(clock, 0.25);
		guard.registerSeek(80);
		expect(guard.consumeSeek(79.5)).toBe(false);
		expect(guard.consumeSeek(80.1)).toBe(true);
	});

	it('forgets one expectation without touching the others', () => {
		const clock = new FakeClock();
		const guard = makeGuard(clock);
		guard.register('play');
		guard.register('pause');
		guard.forget('play');
		expect(guard.consume('play')).toBe(false);
		expect(guard.consume('pause')).toBe(true);
	});

	it('expires a seek expectation after its own window', () => {
		const clock = new FakeClock();
		const guard = makeGuard(clock);
		guard.registerSeek(80);
		clock.advance(SEEK_ECHO_WINDOW_MS);
		expect(guard.consumeSeek(80)).toBe(false);
	});
});

describe('seekEchoToleranceFor', () => {
	it('narrows the tolerance for precise players and keeps it wide for coarse ones', () => {
		expect(seekEchoToleranceFor(FAKE_PLAYER_CAPABILITIES.mp4)).toBe(0.25);
		expect(seekEchoToleranceFor(FAKE_PLAYER_CAPABILITIES.vk)).toBe(SEEK_ECHO_TOLERANCE_SEC);
	});
});
