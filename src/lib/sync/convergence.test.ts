import { describe, expect, it } from 'vitest';
import type { VideoSource } from '../protocol/schemas';
import { FakeClock } from '../testing/fake-clock';
import { FakePlayer } from '../testing/fake-player';
import { FakeTransport, FakeTransportServer } from '../testing/fake-transport';
import { ClockSync } from './clock';
import { SyncEngine } from './engine';

function seededRandom(seed: number): () => number {
	let state = seed >>> 0;
	return () => {
		state = (Math.imul(1_664_525, state) + 1_013_904_223) >>> 0;
		return state / 2 ** 32;
	};
}

function percentile(samples: number[], p: number): number {
	if (samples.length === 0) return 0;
	const sorted = [...samples].sort((a, b) => a - b);
	const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
	return sorted[index] ?? 0;
}

async function flush(): Promise<void> {
	for (let i = 0; i < 4; i += 1) await Promise.resolve();
}

const source: VideoSource = { type: 'youtube', videoId: 'dQw4w9WgXcQ' };
const TOTAL_MS = 10 * 60 * 1000;
const STEP_MS = 50;
const WARMUP_MS = 10_000;
const SAMPLE_EVERY_MS = 500;
const ROOM_ID = '00000000-0000-4000-8000-000000000099';
const HOST_ID = '00000000-0000-4000-8000-000000000001';

describe('SyncEngine convergence simulation', () => {
	it('3 clients, seeded noise, ±200 ppm, 10 minutes: p95 ≤ 0.5 s', async () => {
		const serverClock = new FakeClock();
		const server = new FakeTransportServer(serverClock);
		server.faults = {
			latencyMs: 20,
			latencyJitterMs: 280,
			lossRate: 0.02, // loss 2%
			duplicateRate: 0.02, // duplicates
			reorderRate: 0.02, // reordering
			random: seededRandom(20261211)
		};

		const clientClocks = [new FakeClock(), new FakeClock(), new FakeClock()];
		const transports = clientClocks.map(
			(_clock, index) =>
				new FakeTransport(serverClock, {
					server,
					userId: `00000000-0000-4000-8000-${(index + 1).toString(16).padStart(12, '0')}`
				})
		);
		const players = clientClocks.map((clock) => new FakePlayer(clock, { durationSec: 600 }));
		const syncs = clientClocks.map((clock) => new ClockSync(clock));
		const engines = clientClocks.map(
			(clock, index) =>
				new SyncEngine({
					clock,
					player: players[index]!,
					transport: transports[index]!,
					roomId: ROOM_ID,
					clockSync: syncs[index]!,
					isHost: () => index === 0
				})
		);

		const startServerMs = serverClock.mono();
		const roomState = {
			version: 1,
			hostId: HOST_ID,
			source,
			status: 'playing' as const,
			anchorPosition: 0,
			anchorAtMs: startServerMs,
			rate: 1,
			updatedAtMs: startServerMs,
			queue: []
		};
		for (const engine of engines) await engine.applyState(roomState);
		for (const engine of engines) engine.start();

		const samples: number[] = [];
		let nextSampleMs = WARMUP_MS;
		let nextClockMeasureMs = 0;
		let driftInjected = false;
		const ppm = [-200, 0, 200];

		for (let elapsed = 0; elapsed < TOTAL_MS; elapsed += STEP_MS) {
			serverClock.advance(STEP_MS);
			for (let i = 0; i < clientClocks.length; i += 1) {
				clientClocks[i]!.advance(STEP_MS * (1 + ppm[i]! / 1_000_000));
			}
			await flush();

			// A real adapter drift: without correction this stays 2 s off until the end.
			if (!driftInjected && elapsed >= WARMUP_MS + 60_000) {
				driftInjected = true;
				players[1]!.simulateDrift(2);
			}

			if (elapsed >= nextClockMeasureMs) {
				for (let i = 0; i < syncs.length; i += 1) {
					await syncs[i]!.measure(async () => ({
						serverNowMs: await transports[i]!.serverTimeMs()
					}));
				}
				nextClockMeasureMs += 5000;
			}

			if (elapsed >= WARMUP_MS && elapsed >= nextSampleMs) {
				const expectedPosition = (serverClock.mono() - startServerMs) / 1000;
				for (const player of players)
					samples.push(Math.abs(player.getPosition() - expectedPosition));
				nextSampleMs += SAMPLE_EVERY_MS;
			}
		}

		const p95 = percentile(samples, 95);
		expect(samples.length).toBeGreaterThan(1000);
		expect(p95).toBeLessThanOrEqual(0.5);
		// The injected drift was actually corrected by the engine, not just diluted by time.
		expect(driftInjected).toBe(true);
		expect(players[1]!.calls.seek + players[1]!.calls.setRate).toBeGreaterThan(0);
		expect(samples.at(-1) ?? Number.POSITIVE_INFINITY).toBeLessThan(0.3);

		for (const engine of engines) engine.destroy();
	}, 30_000);
});
