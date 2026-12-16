import { describe, expect, it, vi } from 'vitest';
import type { CommandResult, RoomCommand, RoomState, VideoSource } from '../protocol/schemas';
import {
	HOST_ABSENT_CLAIM_MS,
	HOST_ABSENT_SERVER_MS,
	PLAYER_LOAD_TIMEOUT_MS,
	SEEK_DEBOUNCE_MS,
	SEEK_COOLDOWN_MS
} from '../protocol/constants';
import { FakeClock } from '../testing/fake-clock';
import { FakePlayer } from '../testing/fake-player';
import { FakeTransport } from '../testing/fake-transport';
import { ClockSync } from './clock';
import { PLAY_TIMEOUT_MS } from './config';
import { SyncEngine, type SyncNotice } from './engine';

const source: VideoSource = { type: 'youtube', videoId: 'dQw4w9WgXcQ' };
const hostId = '00000000-0000-4000-8000-000000000001';
const roomId = '00000000-0000-4000-8000-000000000099';

function makeState(overrides: Partial<RoomState> = {}): RoomState {
	return {
		version: 1,
		hostId,
		source,
		status: 'paused',
		anchorPosition: 0,
		anchorAtMs: 0,
		rate: 1,
		updatedAtMs: 0,
		queue: [],
		...overrides
	};
}

interface MadeEngine {
	clock: FakeClock;
	player: FakePlayer;
	transport: FakeTransport;
	engine: SyncEngine;
	notices: SyncNotice[];
}

function makeEngine(
	options: { isHost?: boolean; player?: FakePlayer; clock?: FakeClock } = {}
): MadeEngine {
	const clock = options.clock ?? new FakeClock();
	const player = options.player ?? new FakePlayer(clock);
	const transport = new FakeTransport(clock, { userId: hostId });
	const clockSync = new ClockSync(clock);
	clockSync.addSample(clock.mono(), clock.mono(), clock.mono());
	const notices: SyncNotice[] = [];
	const engine = new SyncEngine({
		clock,
		player,
		transport,
		roomId,
		clockSync,
		isHost: () => options.isHost ?? true,
		onNotice: (notice) => notices.push(notice)
	});
	return { clock, player, transport, engine, notices };
}

async function flush(): Promise<void> {
	for (let i = 0; i < 12; i += 1) await Promise.resolve();
}

function conflict(): CommandResult {
	return { ok: false, code: 'version_conflict', serverNowMs: 0 };
}

function resetCalls(player: FakePlayer): void {
	for (const key of Object.keys(player.calls) as (keyof typeof player.calls)[])
		player.calls[key] = 0;
}

describe('SyncEngine state acceptance', () => {
	it('applies only newer versions and ignores duplicates and reordered old events', async () => {
		const { engine, player } = makeEngine();
		await engine.applyState(makeState({ version: 3, anchorPosition: 4 }));
		const loadsAfterFirst = player.calls.load;

		await engine.applyState(makeState({ version: 3, anchorPosition: 9 }));
		await engine.applyState(makeState({ version: 2, anchorPosition: 10 }));
		expect(engine.version).toBe(3);
		expect(engine.roomState?.anchorPosition).toBe(4);
		expect(player.calls.load).toBe(loadsAfterFirst);

		await engine.applyState(makeState({ version: 8, anchorPosition: 11 }));
		expect(engine.version).toBe(8);
		expect(engine.roomState?.anchorPosition).toBe(11);
	});

	it('reloads when source changes and pauses when source is removed', async () => {
		const { engine, player } = makeEngine();
		await engine.applyState(makeState({ version: 1, source: null }));
		await engine.applyState(makeState({ version: 2, source }));
		expect(player.calls.load).toBe(1);

		await engine.applyState(makeState({ version: 3, source: null }));
		expect(engine.roomState?.source).toBeNull();
	});
});

async function correctionEngine(
	status: 'playing' | 'paused',
	position: number,
	drift: number,
	preset?: 'mp4' | 'youtube' | 'vk'
) {
	const clock = new FakeClock();
	const player = preset ? new FakePlayer(clock, { preset }) : undefined;
	const made = makeEngine({ player, clock });
	const { engine, player: actualPlayer } = made;
	const anchorAtMs = clock.mono();
	await engine.applyState(makeState({ version: 1, status, anchorPosition: position, anchorAtMs }));
	resetCalls(actualPlayer);

	const getPosition = vi
		.spyOn(actualPlayer, 'getPosition')
		.mockReturnValue(status === 'paused' ? position + drift : drift);
	const getStatus = vi
		.spyOn(actualPlayer, 'getStatus')
		.mockReturnValue(status === 'paused' ? 'paused' : 'playing');
	const seek = vi.spyOn(actualPlayer, 'seek').mockImplementation(() => {});
	const setRate = vi.spyOn(actualPlayer, 'setRate').mockImplementation(() => {});
	const play = vi.spyOn(actualPlayer, 'play').mockResolvedValue(undefined);
	const pause = vi.spyOn(actualPlayer, 'pause').mockImplementation(() => {});
	return { ...made, player: actualPlayer, getPosition, getStatus, seek, setRate, play, pause };
}

describe('SyncEngine correction', () => {
	it('paused: seeks when drift exceeds ignoreBelow and pauses a playing player', async () => {
		const seeking = await correctionEngine('paused', 10, 1);
		// Loading the source already ran a tick that sought; its cooldown has to pass first.
		seeking.clock.advance(SEEK_COOLDOWN_MS);
		await seeking.engine.tick();
		expect(seeking.seek).toHaveBeenCalledWith(10);
		seeking.engine.destroy();

		const playing = await correctionEngine('paused', 10, 0);
		playing.getStatus.mockReturnValue('playing');
		await playing.engine.tick();
		expect(playing.pause).toHaveBeenCalledOnce();
	});

	it('paused: a seek starts a cooldown so it is not repeated every tick', async () => {
		const made = await correctionEngine('paused', 10, 1);
		// The tick that ran while the source loaded already seeked; wait out its cooldown.
		made.clock.advance(SEEK_COOLDOWN_MS);
		await made.engine.tick();
		expect(made.seek).toHaveBeenCalledOnce();
		made.seek.mockClear();

		await made.engine.tick();
		expect(made.seek).not.toHaveBeenCalled();

		made.clock.advance(SEEK_COOLDOWN_MS);
		await made.engine.tick();
		expect(made.seek).toHaveBeenCalledOnce();
	});

	it('ended follower follows a room rewind: seeks to expected and resumes playback', async () => {
		const clock = new FakeClock();
		const player = new FakePlayer(clock, { durationSec: 60 });
		const { engine } = makeEngine({ clock, player, isHost: false });
		await engine.applyState(
			makeState({ version: 1, status: 'playing', anchorPosition: 60, anchorAtMs: clock.mono() })
		);

		player.simulateEnded();
		await flush();
		expect(player.getStatus()).toBe('ended');

		await engine.applyState(
			makeState({ version: 2, status: 'playing', anchorPosition: 0, anchorAtMs: clock.mono() })
		);
		await flush();

		expect(player.calls.seek).toBe(1);
		expect(player.calls.play).toBeGreaterThan(1);
		expect(player.getStatus()).toBe('playing');
	});

	it('playing: resets rate below ignoreBelow when soft correction is active', async () => {
		const made = await correctionEngine('playing', 0, 0.5);
		await made.engine.tick();
		expect(made.setRate).toHaveBeenCalledWith(0.95);

		made.setRate.mockClear();
		made.getPosition.mockReturnValue(0);
		await made.engine.tick();
		expect(made.setRate).toHaveBeenCalledWith(1);
	});

	it('playing: soft rate is drift-signed; hardAbove seeks; no soft rate for disabled players', async () => {
		const ahead = await correctionEngine('playing', 0, 0.5);
		await ahead.engine.tick();
		expect(ahead.setRate).toHaveBeenCalledWith(0.95);

		const behind = await correctionEngine('playing', 0, -0.5);
		await behind.engine.tick();
		expect(behind.setRate).toHaveBeenCalledWith(1.05);

		const hard = await correctionEngine('playing', 0, 3);
		await hard.engine.tick();
		expect(hard.seek).toHaveBeenCalledWith(0);
		expect(hard.setRate).not.toHaveBeenCalled();
	});

	it('playing: hard seek starts cooldown; immediate resync bypasses cooldown', async () => {
		const made = await correctionEngine('playing', 0, 3);
		await made.engine.tick();
		made.seek.mockClear();
		await made.engine.tick();
		expect(made.seek).not.toHaveBeenCalled();

		made.clock.advance(500);
		await made.engine.tick();
		expect(made.seek).not.toHaveBeenCalled();
		await made.engine.tick(true);
		expect(made.seek).toHaveBeenCalledOnce();
	});

	it('playing: hard seek cooldown expires', async () => {
		const made = await correctionEngine('playing', 0, 3);
		// Keep drift fixed at +3 s despite room `expected` advancing in wall-clock time.
		made.getPosition.mockImplementation(() => made.clock.mono() / 1000 + 3);
		await made.engine.tick();
		made.seek.mockClear();
		made.clock.advance(500);
		await made.engine.tick();
		expect(made.seek).not.toHaveBeenCalled();

		made.clock.advance(SEEK_COOLDOWN_MS - 500);
		await made.engine.tick();
		expect(made.seek).toHaveBeenCalled();
	});

	it('a confirmed newer state clears the local cooldown so the follow-up seek is immediate', async () => {
		const made = await correctionEngine('playing', 0, 3);
		await made.engine.tick();
		expect(made.seek).toHaveBeenCalledOnce();
		made.seek.mockClear();
		await made.engine.tick();
		expect(made.seek).not.toHaveBeenCalled(); // own correction cooldown is still active

		// The host jumped far ahead: only a new confirmed version may lift the cooldown.
		made.getPosition.mockReturnValue(0);
		await made.engine.applyState(
			makeState({
				version: 2,
				status: 'playing',
				anchorPosition: 60,
				anchorAtMs: made.clock.mono()
			})
		);

		expect(made.seek).toHaveBeenCalledWith(60);
	});

	it('hardAbove boundary uses soft correction, and paused uses paused threshold', async () => {
		const made = await correctionEngine('playing', 0, 2);
		await made.engine.tick();
		expect(made.seek).not.toHaveBeenCalled();
		expect(made.setRate).toHaveBeenCalledWith(0.95);
	});

	it('VK profile: 1 s precision raises thresholds and disables soft rate', async () => {
		const within = await correctionEngine('playing', 0, 1.5, 'vk');
		await within.engine.tick();
		expect(within.setRate).not.toHaveBeenCalled();
		expect(within.seek).not.toHaveBeenCalled();
		within.engine.destroy();

		const beyond = await correctionEngine('playing', 0, 2.5, 'vk');
		await beyond.engine.tick();
		expect(beyond.seek).toHaveBeenCalledWith(0);
		expect(beyond.setRate).not.toHaveBeenCalled();
		beyond.engine.destroy();
	});

	it('does no correction while buffering/ad/loading and resyncs when playing returns', async () => {
		const made = await correctionEngine('playing', 0, 3);
		for (const status of ['buffering', 'ad', 'loading'] as const) {
			made.getStatus.mockReturnValue(status);
			made.seek.mockClear();
			made.setRate.mockClear();
			await made.engine.tick();
			expect(made.seek).not.toHaveBeenCalled();
			expect(made.setRate).not.toHaveBeenCalled();
		}

		made.getStatus.mockReturnValue('playing');
		made.seek.mockClear();
		await made.engine.tick();
		expect(made.seek).toHaveBeenCalled();
	});

	it('does not fight buffering while room is playing', async () => {
		const made = await correctionEngine('playing', 0, 3);
		made.getStatus.mockReturnValue('buffering');
		await made.engine.tick();
		expect(made.seek).not.toHaveBeenCalled();
	});

	it('publishes catching_up/ad presence without affecting other clients', () => {
		const { engine, player } = makeEngine();
		player.setStatus('buffering');
		expect(engine.getPresencePlayerStatus()).toBe('catching_up');
		player.setStatus('ad');
		expect(engine.getPresencePlayerStatus()).toBe('ad');
	});
});

describe('SyncEngine echo and host actions', () => {
	it('EchoGuard suppresses own events but turns later user events into commands', async () => {
		const { engine, player, transport } = makeEngine();
		const commands: RoomCommand[] = [];
		vi.spyOn(transport, 'applyCommand').mockImplementation((_roomId, _version, command) => {
			commands.push(command);
			return Promise.resolve(conflict());
		});

		await engine.applyState(makeState({ version: 1, status: 'paused' }));
		player.userPlay(); // user action, not echo
		await flush();
		expect(commands.some((command) => command.type === 'play')).toBe(true);

		commands.length = 0;
		player.userPause();
		await flush();
		expect(commands.some((command) => command.type === 'pause')).toBe(true);
	});

	it('non-host user actions roll back and emit not_host, never send commands', async () => {
		const { engine, player, transport, notices } = makeEngine({ isHost: false });
		const applyCommand = vi.spyOn(transport, 'applyCommand');
		await engine.applyState(makeState({ version: 1, status: 'playing', anchorAtMs: 0 }));

		player.userPause();
		await flush();
		expect(applyCommand).not.toHaveBeenCalled();
		expect(notices).toContain('not_host');
	});

	it('ended on host sends pause(duration), once', async () => {
		const clock = new FakeClock();
		const player = new FakePlayer(clock, { durationSec: 60 });
		const { engine, transport } = makeEngine({ clock, player });
		const commands: RoomCommand[] = [];
		vi.spyOn(transport, 'applyCommand').mockImplementation((_roomId, _version, command) => {
			commands.push(command);
			return Promise.resolve(conflict());
		});
		await engine.applyState(makeState({ version: 1, status: 'playing', anchorAtMs: clock.mono() }));

		player.simulateEnded();
		await flush();
		player.simulateEnded(); // already ended; still duplicate protection
		await flush();
		const pauses = commands.filter((command) => command.type === 'pause');
		expect(pauses).toEqual([{ type: 'pause', position: 60 }]);
	});

	it('ended on host with a non-empty queue sends queue_play_next once, not pause', async () => {
		const clock = new FakeClock();
		const player = new FakePlayer(clock, { durationSec: 60 });
		const { engine, transport } = makeEngine({ clock, player });
		const commands: RoomCommand[] = [];
		vi.spyOn(transport, 'applyCommand').mockImplementation((_roomId, _version, command) => {
			commands.push(command);
			return Promise.resolve(conflict());
		});
		await engine.applyState(
			makeState({
				version: 1,
				status: 'playing',
				anchorAtMs: clock.mono(),
				queue: [{ type: 'youtube', videoId: 'aaaaaaaaaaa' }]
			})
		);

		player.simulateEnded();
		await flush();
		player.simulateEnded();
		await flush();
		expect(commands.filter((command) => command.type === 'queue_play_next')).toEqual([
			{ type: 'queue_play_next' }
		]);
		expect(commands.some((command) => command.type === 'pause')).toBe(false);
	});

	it('seek storm debounces to one seek with the latest accurate position', async () => {
		const { engine, player, transport, clock } = makeEngine();
		const commands: RoomCommand[] = [];
		vi.spyOn(transport, 'applyCommand').mockImplementation((_roomId, _version, command) => {
			commands.push(command);
			return Promise.resolve(conflict());
		});
		await engine.applyState(makeState({ version: 1, status: 'playing' }));

		player.userSeek(1);
		player.userSeek(2);
		player.userSeek(3);
		clock.advance(SEEK_DEBOUNCE_MS);
		await flush();

		const seeks = commands.filter((command) => command.type === 'seek');
		expect(seeks).toEqual([{ type: 'seek', position: 3 }]);
	});

	it('a debounced seek survives an unrelated confirmed state', async () => {
		const { engine, player, transport, clock } = makeEngine();
		const commands: RoomCommand[] = [];
		vi.spyOn(transport, 'applyCommand').mockImplementation((_roomId, _version, command) => {
			commands.push(command);
			return Promise.resolve(conflict());
		});
		await engine.applyState(makeState({ version: 1, status: 'playing', anchorAtMs: clock.mono() }));

		player.userSeek(5);
		await engine.applyState(makeState({ version: 2, status: 'playing', anchorAtMs: clock.mono() }));
		clock.advance(SEEK_DEBOUNCE_MS);
		await flush();

		expect(commands.filter((command) => command.type === 'seek')).toEqual([
			{ type: 'seek', position: 5 }
		]);
	});
});

describe('SyncEngine command queue', () => {
	it('keeps one in flight and merges pending commands, retaining the latest accurate one', async () => {
		const { engine, transport, clock } = makeEngine();
		const commands: RoomCommand[] = [];
		let releaseFirst!: () => void;
		const firstGate = new Promise<void>((resolve) => {
			releaseFirst = resolve;
		});
		vi.spyOn(transport, 'applyCommand').mockImplementation(async (_roomId, _version, command) => {
			commands.push(command);
			if (commands.length === 1) await firstGate;
			return { ok: false, code: 'version_conflict', serverNowMs: clock.mono() };
		});
		await engine.applyState(makeState({ version: 1, status: 'paused' }));

		const first = engine.enqueue({ type: 'play', position: 0 });
		await flush();
		expect(commands).toHaveLength(1);
		void engine.enqueue({ type: 'pause', position: 1 });
		void engine.enqueue({ type: 'play', position: 2 }); // latest replaces pending pause
		void engine.enqueue({ type: 'pause', position: 3 }); // latest replaces pending play
		void engine.enqueue({ type: 'pause', position: 4 }); // replace pending pause
		await flush();
		expect(commands).toHaveLength(1); // no parallel RPC while first is in flight

		releaseFirst();
		await flush();
		await first;
		expect(commands).toHaveLength(2);
		expect(commands[1]).toEqual({ type: 'pause', position: 4 });
	});

	it('a confirmed source change keeps a queued set_source', async () => {
		const { engine, transport, clock } = makeEngine();
		const sourceB: VideoSource = { type: 'youtube', videoId: 'BBBBBBBBBBB' };
		const sourceC: VideoSource = { type: 'youtube', videoId: 'CCCCCCCCCCC' };
		const commands: RoomCommand[] = [];
		const gates: Array<() => void> = [];
		vi.spyOn(transport, 'applyCommand').mockImplementation((_roomId, _version, command) => {
			commands.push(command);
			const version = commands.length + 1;
			return new Promise<CommandResult>((resolve) => {
				gates.push(() =>
					resolve({
						ok: true,
						state: makeState({
							version,
							source: command.type === 'set_source' ? command.source : source,
							status: 'paused',
							anchorAtMs: clock.mono()
						}),
						serverNowMs: clock.mono()
					})
				);
			});
		});
		await engine.applyState(makeState({ version: 1, source, status: 'paused' }));

		const first = engine.enqueue({ type: 'set_source', source: sourceB });
		await flush();
		const second = engine.enqueue({ type: 'set_source', source: sourceC });
		await flush();
		expect(commands).toHaveLength(1);

		gates[0]!();
		await flush();
		expect(commands).toHaveLength(2);
		expect(commands[1]).toEqual({ type: 'set_source', source: sourceC });

		gates[1]!();
		await Promise.all([first, second]);
		expect(engine.roomState?.source).toEqual(sourceC);
	});

	it('on version_conflict applies returned state, drops the action, and reports version_conflict', async () => {
		const { engine, transport, notices, clock } = makeEngine();
		vi.spyOn(transport, 'applyCommand').mockResolvedValue({
			ok: false,
			code: 'version_conflict',
			state: makeState({ version: 4, anchorPosition: 9, anchorAtMs: clock.mono() }),
			serverNowMs: clock.mono()
		});
		await engine.applyState(makeState({ version: 1, status: 'paused' }));
		await engine.enqueue({ type: 'play', position: 1 });

		expect(engine.version).toBe(4);
		expect(engine.roomState?.anchorPosition).toBe(9);
		expect(notices).toContain('version_conflict');
	});

	it('not_eligible claims are silent no-ops; claim_host fires after host absence threshold', async () => {
		const { engine, transport, clock, notices } = makeEngine({ isHost: false });
		const claimHost = vi.spyOn(transport, 'claimHost').mockResolvedValue({
			ok: false,
			code: 'not_eligible',
			serverNowMs: clock.mono()
		});
		await engine.applyState(makeState({ version: 1, status: 'paused' }));
		engine.setHostPresent(false);
		clock.advance(HOST_ABSENT_CLAIM_MS);
		await engine.tick();
		await flush();
		expect(claimHost).not.toHaveBeenCalled();

		clock.advance(HOST_ABSENT_SERVER_MS - HOST_ABSENT_CLAIM_MS);
		await engine.tick();
		await flush();

		expect(claimHost).toHaveBeenCalledWith(roomId);
		expect(notices).not.toContain('command_failed');
		expect(notices).not.toContain('not_eligible');

		// A refusal is retried only once the remaining server-side window has passed.
		clock.advance(HOST_ABSENT_SERVER_MS - HOST_ABSENT_CLAIM_MS - 1);
		await engine.tick();
		await flush();
		expect(claimHost).toHaveBeenCalledTimes(1);

		clock.advance(1);
		await engine.tick();
		await flush();
		expect(claimHost).toHaveBeenCalledTimes(2);
	});

	it('a failed ended-pause retry cannot deadlock the state queue', async () => {
		const clock = new FakeClock();
		const player = new FakePlayer(clock, { durationSec: 60 });
		const { engine, transport } = makeEngine({ clock, player });
		let pauseAttempts = 0;
		vi.spyOn(transport, 'applyCommand').mockImplementation((_roomId, _version, command) => {
			if (command.type !== 'pause') return Promise.resolve(conflict());
			pauseAttempts += 1;
			if (pauseAttempts === 1) return Promise.reject(new Error('network down'));
			// A confirmed state from the server: applying it from inside the pump is what
			// used to close the cycle tick -> handleEnded -> pump -> applyState -> tick.
			return Promise.resolve({
				ok: true,
				state: makeState({ version: 3, status: 'playing', anchorAtMs: clock.mono() }),
				serverNowMs: clock.mono()
			});
		});
		await engine.applyState(makeState({ version: 1, status: 'playing', anchorAtMs: clock.mono() }));

		player.simulateEnded();
		await flush();
		expect(pauseAttempts).toBe(1);

		clock.advance(SEEK_COOLDOWN_MS);
		const settled: string[] = [];
		void engine
			.applyState(makeState({ version: 2, status: 'playing', anchorAtMs: clock.mono() }))
			.then(() => settled.push('applied'));
		for (let i = 0; i < 200; i += 1) await Promise.resolve();

		expect(settled).toEqual(['applied']);
		expect(pauseAttempts).toBe(2);
	});
});

describe('SyncEngine scheduling', () => {
	it('runs ticks on TICK_INTERVAL_MS, cleans timers and player listeners on destroy', async () => {
		const { engine, player, clock } = makeEngine();
		await engine.applyState(makeState({ version: 1, status: 'paused' }));
		engine.start();
		const pendingBefore = clock.pendingTimers();
		expect(pendingBefore).toBeGreaterThan(0);
		clock.advance(500);
		await flush();
		engine.destroy();
		const pendingAfter = clock.pendingTimers();
		expect(pendingAfter).toBe(0);

		player.userSeek(4); // listener removed; no rollback/scheduling after destroy
		const seekCountAfterUserAction = player.calls.seek;
		clock.advance(1000);
		await flush();
		expect(player.calls.seek).toBe(seekCountAfterUserAction);
	});
});

describe('Review regressions', () => {
	const sourceA: VideoSource = { type: 'youtube', videoId: 'AAAAAAAAAAA' };
	const sourceB: VideoSource = { type: 'youtube', videoId: 'BBBBBBBBBBB' };

	it('serializes concurrent source changes and always restores the latest confirmed source', async () => {
		const { engine, player } = makeEngine();
		const loadedSources: VideoSource[] = [];
		const pendingLoads: ReturnType<typeof deferredVoid>[] = [];
		vi.spyOn(player, 'load').mockImplementation((incomingSource) => {
			loadedSources.push(incomingSource);
			const deferred = deferredVoid();
			pendingLoads.push(deferred);
			return deferred.promise;
		});

		const first = engine.applyState(makeState({ version: 1, source: sourceA, status: 'paused' }));
		const second = engine.applyState(makeState({ version: 2, source: sourceB, status: 'paused' }));
		await flush();
		expect(pendingLoads).toHaveLength(1);
		expect(loadedSources[0]).toEqual(sourceA);

		pendingLoads[0]!.resolve();
		await flush();
		expect(pendingLoads).toHaveLength(2);
		expect(loadedSources[1]).toEqual(sourceB);

		pendingLoads[1]!.resolve();
		await flush();
		await first;
		await second;
		expect(engine.roomState?.version).toBe(2);
		expect(loadedSources.at(-1)).toEqual(sourceB);
	});

	it('a newer confirmed source called first wins; an older reordered source cannot reload stale media', async () => {
		const { engine, player } = makeEngine();
		const loadedSources: VideoSource[] = [];
		vi.spyOn(player, 'load').mockImplementation((incomingSource) => {
			loadedSources.push(incomingSource);
			return Promise.resolve();
		});

		await Promise.all([
			engine.applyState(makeState({ version: 2, source: sourceB })),
			engine.applyState(makeState({ version: 1, source: sourceA }))
		]);
		expect(engine.version).toBe(2);
		expect(loadedSources.at(-1)).toEqual(sourceB);
	});

	it('paused rooms skip pause/seek/reset while buffering, ad, or loading', async () => {
		for (const status of ['buffering', 'ad', 'loading'] as const) {
			const made = await correctionEngine('paused', 10, 1);
			made.getStatus.mockReturnValue(status);
			await made.engine.tick();
			expect(made.pause).not.toHaveBeenCalled();
			expect(made.seek).not.toHaveBeenCalled();
			expect(made.setRate).not.toHaveBeenCalled();
			made.engine.destroy();
		}
	});

	it('source change cancels scheduled seek for old source', async () => {
		const { engine, player, transport, clock } = makeEngine();
		const applyCommand = vi.spyOn(transport, 'applyCommand').mockResolvedValue(conflict());
		await engine.applyState(makeState({ version: 1, source: sourceA, status: 'paused' }));
		player.userSeek(5);
		await engine.applyState(makeState({ version: 2, source: sourceB, status: 'paused' }));
		clock.advance(SEEK_DEBOUNCE_MS);
		await flush();
		expect(applyCommand).not.toHaveBeenCalled();
	});

	it('soft correction is reset before hard seek', async () => {
		const made = await correctionEngine('playing', 0, 0.5);
		await made.engine.tick();
		made.setRate.mockClear();
		made.getPosition.mockReturnValue(3);
		await made.engine.tick();
		expect(made.setRate).toHaveBeenCalledWith(1);
	});

	it('invalid runtime state and commands are rejected; non-finite correction cannot silently disable sync', async () => {
		const { engine, player, transport } = makeEngine();
		const applyCommand = vi.spyOn(transport, 'applyCommand').mockResolvedValue(conflict());
		const invalidState = makeState();
		invalidState.version = Number.NaN;
		invalidState.anchorPosition = Number.NaN;
		invalidState.anchorAtMs = -1;
		invalidState.rate = 0;
		invalidState.hostId = 'not-a-uuid';
		await engine.applyState(invalidState);
		expect(engine.version).toBe(0);

		await engine.applyState(makeState({ version: 1, status: 'paused' }));
		await engine.enqueue({ type: 'seek', position: Number.NaN });
		await engine.enqueue({ type: 'play', position: Number.POSITIVE_INFINITY });
		expect(applyCommand).not.toHaveBeenCalled();

		// Separate player-output check uses a correction-ready room.
		const made = await correctionEngine('playing', 0, 0);
		made.getPosition.mockReturnValue(Number.NaN);
		await made.engine.tick();
		expect(made.notices).toContain('player_error');
		void player;
	});

	it('ended + version_conflict retries pause once only if server remains playing', async () => {
		const clock = new FakeClock();
		const player = new FakePlayer(clock, { durationSec: 60 });
		const { engine, transport } = makeEngine({ clock, player });
		let pauseAttempts = 0;
		vi.spyOn(transport, 'applyCommand').mockImplementation((_roomId, _version, command) => {
			if (command.type !== 'pause') return Promise.resolve(conflict());
			pauseAttempts += 1;
			if (pauseAttempts === 1) {
				return Promise.resolve({
					ok: false,
					code: 'version_conflict',
					state: makeState({
						version: 2,
						status: 'playing',
						anchorAtMs: clock.mono(),
						anchorPosition: 1
					}),
					serverNowMs: clock.mono()
				});
			}
			return Promise.resolve({
				ok: true,
				state: makeState({
					version: 3,
					status: 'paused',
					anchorPosition: 60,
					anchorAtMs: clock.mono()
				}),
				serverNowMs: clock.mono()
			});
		});
		await engine.applyState(makeState({ version: 1, status: 'playing', anchorAtMs: clock.mono() }));
		player.simulateEnded();
		await flush();

		expect(pauseAttempts).toBe(2);
		expect(engine.roomState?.status).toBe('paused');
	});

	it('ended + version_conflict retries queue_play_next once with the returned queue', async () => {
		const clock = new FakeClock();
		const player = new FakePlayer(clock, { durationSec: 60 });
		const { engine, transport } = makeEngine({ clock, player });
		let playNextAttempts = 0;
		const queued: VideoSource = { type: 'youtube', videoId: 'aaaaaaaaaaa' };
		vi.spyOn(transport, 'applyCommand').mockImplementation((_roomId, _version, command) => {
			if (command.type !== 'queue_play_next') return Promise.resolve(conflict());
			playNextAttempts += 1;
			if (playNextAttempts === 1) {
				return Promise.resolve({
					ok: false,
					code: 'version_conflict',
					state: makeState({
						version: 2,
						status: 'playing',
						anchorAtMs: clock.mono(),
						queue: [queued]
					}),
					serverNowMs: clock.mono()
				});
			}
			return Promise.resolve({
				ok: true,
				state: makeState({
					version: 3,
					source: queued,
					status: 'playing',
					anchorAtMs: clock.mono(),
					queue: []
				}),
				serverNowMs: clock.mono()
			});
		});
		await engine.applyState(
			makeState({ version: 1, status: 'playing', anchorAtMs: clock.mono(), queue: [queued] })
		);
		player.simulateEnded();
		await flush();

		expect(playNextAttempts).toBe(2);
		expect(engine.roomState?.source).toEqual(queued);
	});

	it('ended + version_conflict returned paused is a successful no-op', async () => {
		const clock = new FakeClock();
		const player = new FakePlayer(clock, { durationSec: 60 });
		const { engine, transport } = makeEngine({ clock, player });
		let pauseAttempts = 0;
		vi.spyOn(transport, 'applyCommand').mockImplementation((_roomId, _version, command) => {
			if (command.type !== 'pause') return Promise.resolve(conflict());
			pauseAttempts += 1;
			return Promise.resolve({
				ok: false,
				code: 'version_conflict',
				state: makeState({
					version: 2,
					status: 'paused',
					anchorPosition: 60,
					anchorAtMs: clock.mono()
				}),
				serverNowMs: clock.mono()
			});
		});
		await engine.applyState(makeState({ version: 1, status: 'playing', anchorAtMs: clock.mono() }));
		player.simulateEnded();
		await flush();

		expect(pauseAttempts).toBe(1);
		expect(engine.roomState?.status).toBe('paused');
	});
});

function deferredVoid(): { promise: Promise<void>; resolve: () => void } {
	let resolve!: () => void;
	const promise = new Promise<void>((r) => {
		resolve = r;
	});
	return { promise, resolve };
}

const localSource: VideoSource = {
	type: 'local_mp4',
	fingerprint: 'a'.repeat(64),
	name: 'movie.mp4',
	size: 1024,
	durationSec: 60
};

interface DeferredLoad {
	promise: Promise<void>;
	resolve: () => void;
	reject: (error: unknown) => void;
}

function deferredLoad(): DeferredLoad {
	let resolve!: () => void;
	let reject!: (error: unknown) => void;
	const promise = new Promise<void>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

describe('SyncEngine load context', () => {
	it('resolves the adapter context from the current source', async () => {
		const { engine, player } = makeEngine();
		const file = new File(['x'], 'movie.mp4', { type: 'video/mp4' });
		const resolver = vi.fn(() => ({ file }));
		engine.setLoadContextResolver(resolver);

		await engine.applyState(makeState({ version: 1, source: localSource }));

		expect(resolver).toHaveBeenCalledWith(localSource);
		expect(player.lastLoadContext?.file).toBe(file);
	});

	it('loads without context when no resolver is set', async () => {
		const { engine, player } = makeEngine();
		const load = vi.spyOn(player, 'load');

		await engine.applyState(makeState({ version: 1, source }));

		expect(load).toHaveBeenCalledWith(source, undefined);
	});

	it('a throwing resolver still loads the source and reports player_error', async () => {
		const { engine, player, notices } = makeEngine();
		engine.setLoadContextResolver(() => {
			throw new Error('file unavailable');
		});
		const load = vi.spyOn(player, 'load');

		await engine.applyState(makeState({ version: 1, source: localSource }));

		expect(load).toHaveBeenCalledWith(localSource, undefined);
		expect(notices).toContain('player_error');
	});

	it('reloads the confirmed source into a replaced player', async () => {
		const { engine, player, clock } = makeEngine();
		await engine.applyState(makeState({ version: 1, source }));
		expect(player.calls.load).toBe(1);

		const replacement = new FakePlayer(clock);
		engine.setPlayer(replacement);
		await flush();

		expect(replacement.calls.load).toBe(1);
	});

	it('reloadSource is a no-op without a confirmed source and reloads it otherwise', async () => {
		const { engine, player } = makeEngine();
		await engine.reloadSource();
		expect(player.calls.load).toBe(0);

		await engine.applyState(makeState({ version: 1, source }));
		await engine.reloadSource();
		expect(player.calls.load).toBe(2);
	});

	it('a superseded load stays silent and does not leave loadingSource stuck', async () => {
		const { engine, player, transport, notices } = makeEngine();
		const commands: RoomCommand[] = [];
		vi.spyOn(transport, 'applyCommand').mockImplementation((_roomId, _version, command) => {
			commands.push(command);
			return Promise.resolve(conflict());
		});
		await engine.applyState(makeState({ version: 1, source, status: 'paused' }));

		const pending = [deferredLoad(), deferredLoad()];
		let loadCalls = 0;
		vi.spyOn(player, 'load').mockImplementation(() => {
			const deferred = pending[loadCalls];
			loadCalls += 1;
			return deferred!.promise;
		});

		const first = engine.reloadSource();
		const second = engine.reloadSource();
		await flush();
		expect(loadCalls).toBe(2);

		// The real adapter rejects the previous load when a new one starts.
		pending[0]!.reject({ code: 'load_superseded', message: 'superseded', recoverable: true });
		await flush();
		expect(notices).not.toContain('player_error');

		// Still loading the newer source: user actions are ignored, not turned into commands.
		player.userPause();
		await flush();
		expect(commands).toHaveLength(0);

		pending[1]!.resolve();
		await Promise.all([first, second]);
		player.userPause();
		await flush();
		expect(commands.some((command) => command.type === 'pause')).toBe(true);
	});

	it('stops waiting for a player load that never settles and still applies newer states', async () => {
		const { engine, player, clock, notices } = makeEngine();
		vi.spyOn(player, 'load').mockImplementation(() => new Promise<void>(() => {}));

		const first = engine.applyState(makeState({ version: 1, source }));
		await flush();
		expect(notices).not.toContain('player_error');

		clock.advance(PLAYER_LOAD_TIMEOUT_MS);
		await first;
		expect(notices).toContain('player_error');

		// The queue is not blocked behind the dead load: the next state is applied and ticked.
		await engine.applyState(makeState({ version: 2, source, status: 'paused', anchorPosition: 5 }));
		expect(engine.version).toBe(2);
	});

	it('stays silent when a destroyed adapter drops its load', async () => {
		const { engine, player, notices } = makeEngine();
		await engine.applyState(makeState({ version: 1, source, status: 'paused' }));
		vi.spyOn(player, 'load').mockImplementation(() =>
			Promise.reject(
				Object.assign(new Error('destroyed'), {
					code: 'player_destroyed',
					recoverable: false
				})
			)
		);

		await engine.reloadSource();

		// Unmounting the stage is not a playback error.
		expect(notices).not.toContain('player_error');
	});

	it('restores the playback rate when destroyed', () => {
		const { engine, player } = makeEngine();
		player.setRate(0.95);
		engine.destroy();

		expect(player.getRate()).toBe(1);
	});

	it('maps autoplay failures to play_blocked and other player errors to player_error', () => {
		const { player, notices } = makeEngine();
		player.injectError('autoplay_blocked', 'blocked by browser', true);
		player.injectError('media_error');

		expect(notices).toEqual(['play_blocked', 'player_error']);
	});

	it('destroy cancels the pending player load timeout', async () => {
		const { engine, player, clock } = makeEngine();
		vi.spyOn(player, 'load').mockImplementation(() => new Promise<void>(() => {}));

		void engine.applyState(makeState({ version: 1, source }));
		await flush();
		expect(clock.pendingTimers()).toBe(1);

		engine.destroy();
		expect(clock.pendingTimers()).toBe(0);
	});

	it('an immediate resync requested during a running tick still runs after it', async () => {
		const { engine, player } = makeEngine();
		await engine.applyState(makeState({ version: 1, status: 'playing' }));
		player.setStatus('ready');
		const getPosition = vi.spyOn(player, 'getPosition');
		let releasePlay!: () => void;
		let playCalls = 0;
		vi.spyOn(player, 'play').mockImplementation(() => {
			playCalls += 1;
			if (playCalls === 1) {
				return new Promise<void>((resolve) => {
					releasePlay = resolve;
				});
			}
			return Promise.resolve();
		});

		const running = engine.tick();
		void engine.tick(true);
		releasePlay();
		await running;
		await flush();

		expect(getPosition.mock.calls.length).toBeGreaterThanOrEqual(2);
	});

	it('a play() that never settles cannot hold the tick lock forever', async () => {
		const { engine, player, clock } = makeEngine();
		await engine.applyState(makeState({ version: 1, status: 'playing' }));
		player.setStatus('ready');
		let playCalls = 0;
		vi.spyOn(player, 'play').mockImplementation(() => {
			playCalls += 1;
			return playCalls === 1 ? new Promise<void>(() => {}) : Promise.resolve();
		});

		const hungTick = engine.tick();
		await flush();
		expect(playCalls).toBe(1);

		clock.advance(PLAY_TIMEOUT_MS);
		await hungTick;
		expect(clock.pendingTimers()).toBe(0);

		// The abandoned play() released the lock: the next tick reaches the player again.
		await engine.tick();
		expect(playCalls).toBe(2);
	});

	it('a client that just became host reports an already-ended player once', async () => {
		const clock = new FakeClock();
		const player = new FakePlayer(clock, { durationSec: 60 });
		const transport = new FakeTransport(clock, { userId: hostId });
		const clockSync = new ClockSync(clock);
		clockSync.addSample(clock.mono(), clock.mono(), clock.mono());
		let isHost = false;
		const engine = new SyncEngine({
			clock,
			player,
			transport,
			roomId,
			clockSync,
			isHost: () => isHost
		});
		const commands: RoomCommand[] = [];
		vi.spyOn(transport, 'applyCommand').mockImplementation((_roomId, _version, command) => {
			commands.push(command);
			return Promise.resolve({
				ok: true,
				state: makeState({ version: 2, status: 'paused', anchorPosition: 60 }),
				serverNowMs: clock.mono()
			});
		});
		await engine.applyState(
			makeState({ version: 1, status: 'playing', anchorPosition: 0, anchorAtMs: clock.mono() })
		);
		player.simulateEnded();
		await flush();
		expect(commands).toHaveLength(0);

		isHost = true;
		await engine.tick();
		await flush();
		await engine.tick();

		expect(commands.filter((command) => command.type === 'pause')).toHaveLength(1);
	});

	it('a failed play does not swallow the next user play as an echo', async () => {
		const { engine, player, transport } = makeEngine();
		await engine.applyState(makeState({ version: 1, status: 'playing' }));
		player.setStatus('ready');
		const applyCommand = vi.spyOn(transport, 'applyCommand').mockResolvedValue({
			ok: true,
			state: makeState({ version: 2, status: 'playing' }),
			serverNowMs: 0
		});
		const blocked = new Error('blocked');
		blocked.name = 'NotAllowedError';
		vi.spyOn(player, 'play').mockRejectedValueOnce(blocked);

		await engine.tick();
		expect(applyCommand).not.toHaveBeenCalled();

		player.userPlay();
		await vi.waitFor(() =>
			expect(applyCommand.mock.calls.some(([, , command]) => command.type === 'play')).toBe(true)
		);
	});
});
