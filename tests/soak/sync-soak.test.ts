import { describe, expect, it } from 'vitest';
import type { Clock, ClockCanceller } from '../../src/lib/ports/clock';
import type { RoomCommand, RoomState } from '../../src/lib/protocol/schemas';
import { positionAt } from '../../src/lib/protocol/position';
import { SNAPSHOT_POLL_MS } from '../../src/lib/protocol/constants';
import { FakeClock } from '../../src/lib/testing/fake-clock';
import { FakePlayer, type FakePlayerPreset } from '../../src/lib/testing/fake-player';
import { FakeTransport, FakeTransportServer } from '../../src/lib/testing/fake-transport';
import { ClockSync } from '../../src/lib/sync/clock';
import { SyncEngine } from '../../src/lib/sync/engine';

/**
 * T5.2 soak: two real SyncEngines over a lossy, jittery in-memory transport for 10+ minutes
 * of virtual time. Measures the steady-state divergence the viewer would see (R-1).
 */

/** A client clock whose rate is off by `ppm` while sharing the server's timer queue. */
class DriftClock implements Clock {
	constructor(
		private readonly base: Clock,
		private readonly ppm: number
	) {}

	mono(): number {
		return Math.round(this.base.mono() * (1 + this.ppm / 1_000_000));
	}

	schedule(callback: () => void, intervalMs: number): ClockCanceller {
		return this.base.schedule(callback, intervalMs);
	}
}

async function drainMicrotasks(): Promise<void> {
	for (let i = 0; i < 32; i += 1) await Promise.resolve();
}

interface Sample {
	driftSec: number;
}

interface SoakResult {
	durationMs: number;
	samples: Sample[];
	desyncedSamples: number;
	totalSamples: number;
	seeks: number;
}

const DURATION_MS = 10 * 60_000;
const TICK_MS = 500;
const SAMPLE_EVERY_MS = 1_000;
const SOURCE = { type: 'youtube', videoId: 'dQw4w9WgXcQ' } as const;

function expectedPosition(state: RoomState, serverNowMs: number, durationSec: number): number {
	return Math.min(durationSec, positionAt(state, serverNowMs));
}

/** Deterministic, seeded command plan: play, pause and seek throughout the run. */
function commandAt(elapsedMs: number, durationSec: number): RoomCommand | null {
	if (elapsedMs % 7_500 !== 0) return null;
	const step = Math.floor(elapsedMs / 7_500);
	if (step % 3 === 0) return { type: 'play', position: (step * 13) % durationSec };
	if (step % 3 === 1) return { type: 'pause', position: (step * 7) % durationSec };
	return { type: 'seek', position: (step * 37) % durationSec };
}

async function runSoak(preset: FakePlayerPreset, durationSec: number): Promise<SoakResult> {
	const serverClock = new FakeClock();
	const server = new FakeTransportServer(serverClock);
	server.faults = {
		latencyMs: 20,
		latencyJitterMs: 280,
		lossRate: 0.02,
		reorderRate: 0.04,
		duplicateRate: 0.02
	};

	const hostTransport = new FakeTransport(serverClock, { server });
	const guestTransport = new FakeTransport(serverClock, { server });
	const hostClock = new DriftClock(serverClock, 200);
	const guestClock = new DriftClock(serverClock, -200);
	const hostSync = new ClockSync(hostClock);
	const guestSync = new ClockSync(guestClock);

	const room = server.createRoom(hostTransport.userId, { nickname: 'Host' });
	hostSync.addSample(hostClock.mono(), hostClock.mono(), serverClock.mono());
	guestSync.addSample(guestClock.mono(), guestClock.mono(), serverClock.mono());
	await hostTransport.connect(room.id);
	await guestTransport.connect(room.id);
	await guestTransport.joinRoom({ token: room.joinToken, nickname: 'Guest' });

	const hostPlayer = new FakePlayer(hostClock, { preset, durationSec });
	const guestPlayer = new FakePlayer(guestClock, { preset, durationSec });
	const hostEngine = new SyncEngine({
		clock: hostClock,
		player: hostPlayer,
		transport: hostTransport,
		roomId: room.id,
		clockSync: hostSync,
		isHost: () => true
	});
	const guestEngine = new SyncEngine({
		clock: guestClock,
		player: guestPlayer,
		transport: guestTransport,
		roomId: room.id,
		clockSync: guestSync,
		isHost: () => false
	});

	// RoomSession owns this wiring in the app: transport events feed the engine.
	hostTransport.onState((event) => void hostEngine.applyState(event.state));
	guestTransport.onState((event) => void guestEngine.applyState(event.state));
	await hostEngine.applyState(room.state);
	await guestEngine.applyState(room.state);
	server.applyCommand(hostTransport.userId, room.id, room.state.version, {
		type: 'set_source',
		source: SOURCE
	});
	server.applyCommand(hostTransport.userId, room.id, room.state.version, {
		type: 'play',
		position: 0
	});

	const samples: Sample[] = [];
	let desyncedSamples = 0;
	let totalSamples = 0;
	const startSeeks = guestPlayer.calls.seek;

	for (let elapsed = TICK_MS; elapsed <= DURATION_MS; elapsed += TICK_MS) {
		serverClock.advance(TICK_MS);
		// Transport delivery and the applyState -> tick chain are promise-based, as in the app.
		await drainMicrotasks();

		// Real rooms poll the authoritative snapshot every SNAPSHOT_POLL_MS (the safety net
		// for a lost event) and re-sample the server clock every 10 s.
		if (elapsed % SNAPSHOT_POLL_MS === 0) {
			await hostEngine.applyState(room.state);
			await guestEngine.applyState(room.state);
		}
		if (elapsed % 10_000 === 0) {
			hostSync.addSample(hostClock.mono(), hostClock.mono(), serverClock.mono());
			guestSync.addSample(guestClock.mono(), guestClock.mono(), serverClock.mono());
		}

		const command = commandAt(elapsed, durationSec);
		if (command) server.applyCommand(hostTransport.userId, room.id, room.state.version, command);

		await drainMicrotasks();
		await hostEngine.tick();
		await guestEngine.tick();
		await drainMicrotasks();

		if (elapsed % SAMPLE_EVERY_MS !== 0) continue;
		totalSamples += 1;
		// A dropped state event leaves the guest behind until the next event or snapshot poll:
		// that is a delivery gap, not steady-state drift, so it is counted separately.
		if (guestEngine.version < room.state.version) {
			desyncedSamples += 1;
			continue;
		}
		const expected = expectedPosition(room.state, serverClock.mono(), durationSec);
		const drift = Math.abs(guestPlayer.getPosition() - expected);
		if (Number.isFinite(drift)) samples.push({ driftSec: drift });
	}

	hostEngine.destroy();
	guestEngine.destroy();
	await hostTransport.disconnect();
	await guestTransport.disconnect();

	return {
		durationMs: DURATION_MS,
		samples,
		desyncedSamples,
		totalSamples,
		seeks: guestPlayer.calls.seek - startSeeks
	};
}

function percentile(values: number[], fraction: number): number {
	const sorted = [...values].sort((a, b) => a - b);
	const index = Math.min(sorted.length - 1, Math.floor(fraction * sorted.length));
	return sorted[index] ?? 0;
}

function report(name: string, result: SoakResult): { p95: number } {
	const drifts = result.samples.map((sample) => sample.driftSec);
	const p50 = percentile(drifts, 0.5);
	const p95 = percentile(drifts, 0.95);
	const p99 = percentile(drifts, 0.99);
	const desyncedShare = result.desyncedSamples / result.totalSamples;
	console.info(
		`[soak ${name}] ${(result.durationMs / 60_000).toFixed(0)} min, ` +
			`p50=${p50.toFixed(3)}s p95=${p95.toFixed(3)}s p99=${p99.toFixed(3)}s, ` +
			`seeks=${result.seeks}, desynced=${(desyncedShare * 100).toFixed(1)}%`
	);
	expect(result.samples.length).toBeGreaterThan(0);
	return { p95 };
}

describe('soak: drift over ten minutes of lossy network', () => {
	it('keeps p95 divergence within R-1 for MP4 and YouTube precision', async () => {
		for (const preset of ['mp4', 'youtube'] as const) {
			const result = await runSoak(preset, 120);
			expect(report(preset, result).p95).toBeLessThanOrEqual(0.5);
		}
	}, 120_000);

	it('keeps p95 divergence within R-1 for VK second-precision', async () => {
		const result = await runSoak('vk', 120);
		expect(report('vk', result).p95).toBeLessThanOrEqual(2);
	}, 120_000);
});
