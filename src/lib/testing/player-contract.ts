import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Player, PlayerCapabilities } from '../ports/player';
import type { VideoSource } from '../protocol/schemas';

export interface PlayerInspection {
	rate(): number | null;
	muted(): boolean | null;
	volume(): number | null;
}

export interface PlayerContractHarness {
	player: Player;
	/** Reasonable source for the adapter; the harness may ignore it. */
	source: VideoSource;
	load(): Promise<void>;
	cleanup(): void | Promise<void>;
	/** Observable state for implementations that can report it. */
	inspect?: PlayerInspection;
	/** Exact values the adapter claims, when the contract should pin them. */
	expectedCapabilities?: Partial<PlayerCapabilities>;
}

export interface PlayerContractOptions {
	/** Playback may be unavailable for embed adapters without a user gesture. */
	canPlay?: boolean;
}

type CreateHarness = () => PlayerContractHarness | Promise<PlayerContractHarness>;

/**
 * Reusable Player contract checks (docs/04-players.md §1). Any adapter must pass
 * this suite; adapter-specific behaviour (error codes, media formats) lives next
 * to the adapter.
 */
export function describePlayerContract(
	name: string,
	createHarness: CreateHarness,
	options: PlayerContractOptions = {}
): void {
	const canPlay = options.canPlay ?? true;

	describe(`Player contract: ${name}`, () => {
		let harness: PlayerContractHarness;
		let player: Player;

		beforeEach(async () => {
			harness = await createHarness();
			player = harness.player;
		});

		afterEach(async () => {
			// A failed beforeEach leaves the harness unset; do not mask that error.
			if (harness) await harness.cleanup();
		});

		it('exposes a complete capability description', () => {
			const capabilities = player.capabilities;
			expect(typeof capabilities.softRate).toBe('boolean');
			expect(typeof capabilities.hideNativeControls).toBe('boolean');
			expect(typeof capabilities.reliableSeekEvent).toBe('boolean');
			expect(capabilities.timePrecisionSec).toBeGreaterThan(0);
			if (harness.expectedCapabilities) {
				expect(capabilities).toMatchObject(harness.expectedCapabilities);
			}
		});

		it('starts in the idle status', () => {
			expect(player.getStatus()).toBe('idle');
		});

		it('loads the source, becomes ready and reports a finite duration', async () => {
			const statuses: string[] = [];
			const durations: Array<number | null> = [];
			const stopStatus = player.on('status', (event) => statuses.push(event.status));
			const stopDuration = player.on('duration', (event) => durations.push(event.duration));

			await harness.load();

			expect(player.getStatus()).toBe('ready');
			expect(durations.length).toBeGreaterThan(0);
			const duration = player.getDuration();
			expect(duration).not.toBeNull();
			expect(duration).toBeGreaterThan(0);
			expect(statuses).toContain('loading');
			stopStatus();
			stopDuration();
		});

		it('reports a usable initial position within the duration', async () => {
			await harness.load();
			expect(player.getPosition()).toBeGreaterThanOrEqual(0);
			const duration = player.getDuration();
			if (duration !== null) expect(player.getPosition()).toBeLessThanOrEqual(duration);
		});

		it('emits seeked with the new position', async () => {
			await harness.load();
			player.pause();
			let seeked: number | null = null;
			const stop = player.on('seeked', (event) => {
				seeked = event.position;
			});

			player.seek(0.25);

			await vi.waitFor(() => expect(seeked).not.toBeNull());
			if (seeked === null) throw new Error('seeked event was not emitted');
			const tolerance = Math.max(0.05, player.capabilities.timePrecisionSec * 5);
			expect(Math.abs(seeked - 0.25)).toBeLessThanOrEqual(tolerance);
			stop();
		});

		it('applies playback rate, mute and volume changes', async () => {
			await harness.load();
			expect(() => player.setRate(1.05)).not.toThrow();
			expect(() => player.setMuted(true)).not.toThrow();
			expect(() => player.setVolume(0.5)).not.toThrow();

			if (harness.inspect) {
				// null means the adapter has no observable rate control (VK).
				const rate = harness.inspect.rate();
				if (rate !== null) expect(rate).toBeCloseTo(1.05, 2);
				expect(harness.inspect.muted()).toBe(true);
				expect(harness.inspect.volume()).toBeCloseTo(0.5, 2);
			}
		});

		if (canPlay) {
			it('plays and pauses, emitting the matching events and statuses', async () => {
				await harness.load();
				const events: string[] = [];
				const stopPlay = player.on('play', () => events.push('play'));
				const stopPause = player.on('pause', () => events.push('pause'));
				player.setMuted(true);

				await player.play();
				await vi.waitFor(() => expect(player.getStatus()).toBe('playing'));

				player.pause();
				await vi.waitFor(() => expect(player.getStatus()).toBe('paused'));

				expect(events).toContain('play');
				expect(events).toContain('pause');
				stopPlay();
				stopPause();
			});

			it('stops emitting after listeners unsubscribe', async () => {
				await harness.load();
				let calls = 0;
				const stop = player.on('status', () => {
					calls += 1;
				});
				player.setMuted(true);
				await player.play();
				await vi.waitFor(() => expect(calls).toBeGreaterThan(0));
				stop();
				const callsAfterStop = calls;
				player.pause();
				await vi.waitFor(() => expect(player.getStatus()).toBe('paused'));
				expect(calls).toBe(callsAfterStop);
			});
		}
	});
}
