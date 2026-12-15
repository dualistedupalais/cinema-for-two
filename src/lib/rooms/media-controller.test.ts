import { describe, expect, it, vi } from 'vitest';
import { SEEK_DEBOUNCE_MS } from '../protocol/constants';
import type { VideoSource } from '../protocol/schemas';
import { FakeClock } from '../testing/fake-clock';
import { FakePlayer } from '../testing/fake-player';
import { FakeTransport, FakeTransportServer } from '../testing/fake-transport';
import { POSITION_TICK_MS } from './media-config';
import { RoomMediaController, type MediaControllerOptions } from './media-controller.svelte';
import { RoomSession } from './session.svelte';

const HOST_ID = '00000000-0000-4000-8000-0000000000a1';
const GUEST_ID = '00000000-0000-4000-8000-0000000000b2';
const FINGERPRINT = 'a'.repeat(64);
const DURATION_SEC = 90;

const YOUTUBE_SOURCE: VideoSource = { type: 'youtube', videoId: 'abcdefghijk' };
const LOCAL_SOURCE: VideoSource = {
	type: 'local_mp4',
	fingerprint: FINGERPRINT,
	name: 'movie.mp4',
	size: 2048,
	durationSec: DURATION_SEC
};

async function flushMicrotasks(turns = 20): Promise<void> {
	for (let turn = 0; turn < turns; turn += 1) await Promise.resolve();
}

function fakeHost(): HTMLElement {
	// The controller only stores the mount point and passes it to the adapter factory.
	return {} as HTMLElement;
}

function mp4(bytes = 16): File {
	return new File([new Uint8Array(bytes).fill(7)], 'movie.mp4', { type: 'video/mp4' });
}

async function hostRoom() {
	const clock = new FakeClock();
	const server = new FakeTransportServer(clock);
	const transport = new FakeTransport(clock, { server, userId: HOST_ID });
	const session = new RoomSession({ transport, clock, userId: HOST_ID, nickname: 'Host' });
	const created = await session.createRoom({});
	if (!('roomId' in created)) throw new Error('create failed');
	return { clock, transport, session, roomId: created.roomId };
}

async function guestRoom() {
	const clock = new FakeClock();
	const server = new FakeTransportServer(clock);
	const hostTransport = new FakeTransport(clock, { server, userId: HOST_ID });
	const created = await hostTransport.createRoom({ nickname: 'Host' });
	if (!('roomId' in created)) throw new Error('create failed');
	const transport = new FakeTransport(clock, { server, userId: GUEST_ID });
	const session = new RoomSession({ transport, clock, userId: GUEST_ID, nickname: 'Guest' });
	await session.joinByToken({ token: created.joinToken });
	return { clock, hostTransport, transport, session, roomId: created.roomId };
}

interface Harness {
	controller: RoomMediaController;
	players: FakePlayer[];
	created: Array<{ type: VideoSource['type']; host: HTMLElement }>;
	failNext: (error: Error) => void;
}

function harness(
	session: RoomSession,
	clock: FakeClock,
	options: MediaControllerOptions = {}
): Harness {
	const players: FakePlayer[] = [];
	const created: Array<{ type: VideoSource['type']; host: HTMLElement }> = [];
	let failure: Error | null = null;
	const controller = new RoomMediaController(session, {
		clock,
		createAdapter: (source, host) => {
			created.push({ type: source.type, host });
			if (failure !== null) {
				const error = failure;
				failure = null;
				return Promise.reject(error);
			}
			const player = new FakePlayer(clock, { durationSec: DURATION_SEC });
			players.push(player);
			return Promise.resolve(player);
		},
		computeFingerprint: () => Promise.resolve(FINGERPRINT),
		readDuration: () => Promise.resolve(DURATION_SEC),
		...options
	});
	return {
		controller,
		players,
		created,
		failNext: (error: Error) => {
			failure = error;
		}
	};
}

describe('RoomMediaController', () => {
	it('creates the adapter only after attach and applies volume/muted', async () => {
		const { clock, session } = await hostRoom();
		const { controller, created, players } = harness(session, clock);
		const setPlayer = vi.spyOn(session, 'setPlayer');
		const host = fakeHost();

		await controller.syncSource(LOCAL_SOURCE);
		expect(created).toHaveLength(0);

		controller.attach(host);
		await controller.syncSource(LOCAL_SOURCE);

		expect(created).toEqual([{ type: 'local_mp4', host }]);
		expect(setPlayer).toHaveBeenCalledTimes(1);
		const [player] = players;
		expect(setPlayer).toHaveBeenCalledWith(player);
		expect(player?.getVolume()).toBe(1);
		expect(player?.isMuted()).toBe(false);
		expect(player?.calls.setVolume).toBe(1);
		controller.detach();
	});

	it('destroys the old adapter when attached to a different host', async () => {
		const { clock, session } = await hostRoom();
		const { controller, players } = harness(session, clock);
		controller.attach(fakeHost());
		await controller.syncSource(LOCAL_SOURCE);
		const destroy = vi.spyOn(players[0]!, 'destroy');

		controller.attach(fakeHost());

		expect(destroy).toHaveBeenCalledTimes(1);
		controller.detach();
	});

	it('keeps one adapter while only the source value of the same type changes', async () => {
		const { clock, session } = await hostRoom();
		const { controller, created } = harness(session, clock);
		controller.attach(fakeHost());
		await controller.syncSource(LOCAL_SOURCE);
		const syncWithSource = vi.spyOn(controller.localFile, 'syncWithSource');

		const changed: VideoSource = { ...LOCAL_SOURCE, fingerprint: 'c'.repeat(64) };
		await controller.syncSource(changed);

		expect(created).toHaveLength(1);
		expect(syncWithSource).toHaveBeenCalledWith(changed);
		controller.detach();
	});

	it('replaces the adapter on a type change and reuses the engine', async () => {
		const { clock, transport, session, roomId } = await hostRoom();
		const { controller, created, players } = harness(session, clock);
		controller.attach(fakeHost());

		const first = await transport.applyCommand(roomId, 0, {
			type: 'set_source',
			source: YOUTUBE_SOURCE
		});
		expect(first.ok).toBe(true);
		await flushMicrotasks();
		const youtubeSource = session.roomState?.source ?? null;
		await controller.syncSource(youtubeSource);
		expect(created.map((entry) => entry.type)).toEqual(['youtube']);
		const engine = session.engine;
		expect(engine).not.toBeNull();
		const oldPlayer = players[0];
		const destroy = vi.spyOn(oldPlayer!, 'destroy');

		const second = await transport.applyCommand(roomId, 1, {
			type: 'set_source',
			source: LOCAL_SOURCE
		});
		expect(second.ok).toBe(true);
		await flushMicrotasks();
		await controller.syncSource(session.roomState?.source ?? null);

		expect(created.map((entry) => entry.type)).toEqual(['youtube', 'local_mp4']);
		expect(destroy).toHaveBeenCalledTimes(1);
		expect(session.engine).toBe(engine);
		expect(players[1]?.calls.load).toBe(1);
		controller.detach();
	});

	it('keeps the adapter when the source becomes null', async () => {
		const { clock, session } = await hostRoom();
		const { controller, players } = harness(session, clock);
		controller.attach(fakeHost());
		await controller.syncSource(LOCAL_SOURCE);
		const destroy = vi.spyOn(players[0]!, 'destroy');

		await controller.syncSource(null);

		expect(destroy).not.toHaveBeenCalled();
		expect(controller.playerStatus).toBe('idle');
		expect(controller.positionSec).toBe(0);
		expect(controller.durationSec).toBeNull();
		controller.detach();
	});

	it('reports a factory failure and keeps the previous adapter', async () => {
		const { clock, transport, session, roomId } = await hostRoom();
		const { controller, players, failNext } = harness(session, clock);
		controller.attach(fakeHost());
		await transport.applyCommand(roomId, 0, { type: 'set_source', source: YOUTUBE_SOURCE });
		await flushMicrotasks();
		await controller.syncSource(session.roomState?.source ?? null);
		const oldPlayer = players[0]!;
		const destroy = vi.spyOn(oldPlayer, 'destroy');

		const error = Object.assign(new Error('vk disabled'), { code: 'vk_feature_disabled' });
		failNext(error);
		await controller.syncSource({ type: 'vk', ownerId: '1', videoId: '2' });

		expect(controller.adapterError).toBe('vk_feature_disabled');
		expect(controller.adapterErrorMessage).toBe('vk disabled');
		expect(destroy).not.toHaveBeenCalled();
		controller.setVolume(0.5);
		expect(oldPlayer.getVolume()).toBe(0.5);
		controller.detach();
	});

	it('recreates the adapter on retry and destroys the failed one', async () => {
		const { clock, transport, session, roomId } = await hostRoom();
		const { controller, players, created } = harness(session, clock);
		await transport.applyCommand(roomId, 0, { type: 'set_source', source: LOCAL_SOURCE });
		await flushMicrotasks();
		controller.attach(fakeHost());
		await flushMicrotasks(40);
		const failed = players[0]!;
		const destroy = vi.spyOn(failed, 'destroy');
		failed.injectError('media_error', 'boom');

		await controller.retryAdapter();

		expect(created).toHaveLength(2);
		expect(destroy).toHaveBeenCalledTimes(1);
		expect(players[1]).not.toBe(failed);
		expect(controller.adapterError).toBeNull();
		controller.detach();
	});

	it('sends host play/pause with the state position and clamps seeks', async () => {
		const { clock, transport, session, roomId } = await hostRoom();
		const { controller } = harness(session, clock);
		controller.attach(fakeHost());
		await controller.syncSource(LOCAL_SOURCE);
		const applyCommand = vi.spyOn(transport, 'applyCommand');

		await controller.togglePlay();
		expect(applyCommand.mock.calls.at(-1)?.[2]).toEqual({ type: 'play', position: 0 });

		clock.advance(2000);
		await flushMicrotasks();
		await controller.togglePlay();
		const pause = applyCommand.mock.calls.at(-1)?.[2];
		if (pause?.type !== 'pause') throw new Error('expected a pause command');
		expect(pause.position).toBeCloseTo(2, 1);

		applyCommand.mockClear();
		controller.seekTo(500);
		clock.advance(SEEK_DEBOUNCE_MS);
		await flushMicrotasks();
		const seek = applyCommand.mock.calls.at(-1)?.[2];
		if (seek?.type !== 'seek') throw new Error('expected a seek command');
		expect(seek.position).toBe(DURATION_SEC);
		expect(applyCommand.mock.calls.at(-1)?.[0]).toBe(roomId);
		controller.detach();
	});

	it('restarts from the end and moves the room even when play is refused', async () => {
		const { clock, transport, session, roomId } = await hostRoom();
		const { controller, players } = harness(session, clock);
		await transport.applyCommand(roomId, 0, { type: 'set_source', source: LOCAL_SOURCE });
		await transport.applyCommand(roomId, 1, { type: 'seek', position: DURATION_SEC });
		await flushMicrotasks();
		controller.attach(fakeHost());
		await flushMicrotasks(40);
		const player = players[0]!;
		const play = vi
			.spyOn(player, 'play')
			.mockRejectedValue(new DOMException('blocked', 'NotAllowedError'));

		await controller.togglePlay();

		expect(play).toHaveBeenCalled();
		expect(controller.playBlocked).toBe(true);
		expect(player.calls.seek).toBeGreaterThanOrEqual(1);
		clock.advance(SEEK_DEBOUNCE_MS);
		await flushMicrotasks();
		expect(session.roomState?.anchorPosition).toBe(0);
		controller.detach();
	});

	it('ignores host controls from a guest', async () => {
		const { clock, transport, session } = await guestRoom();
		const { controller } = harness(session, clock);
		controller.attach(fakeHost());
		await controller.syncSource(LOCAL_SOURCE);
		expect(session.engine).not.toBeNull();
		const applyCommand = vi.spyOn(transport, 'applyCommand');

		await controller.togglePlay();
		controller.seekTo(5);
		clock.advance(SEEK_DEBOUNCE_MS);
		await flushMicrotasks();

		expect(applyCommand).not.toHaveBeenCalled();
		controller.detach();
	});

	it('clamps volume, forwards it to the adapter and unmutes on a non-zero volume', async () => {
		const { clock, session } = await hostRoom();
		const { controller, players } = harness(session, clock);
		controller.attach(fakeHost());
		await controller.syncSource(LOCAL_SOURCE);
		const player = players[0]!;

		controller.setVolume(2);
		expect(controller.volume).toBe(1);
		expect(player.getVolume()).toBe(1);

		controller.toggleMuted();
		expect(controller.muted).toBe(true);
		expect(player.isMuted()).toBe(true);

		controller.setVolume(0.3);
		expect(controller.volume).toBe(0.3);
		expect(controller.muted).toBe(false);
		expect(player.isMuted()).toBe(false);
		expect(player.getVolume()).toBe(0.3);
		controller.detach();
	});

	it('flags a blocked autoplay and re-syncs on retry', async () => {
		const { clock, session } = await hostRoom();
		const { controller, players } = harness(session, clock);
		controller.attach(fakeHost());
		await controller.syncSource(LOCAL_SOURCE);

		players[0]!.injectError('autoplay_blocked', 'Press play');
		expect(controller.playBlocked).toBe(true);

		const engine = session.engine;
		if (!engine) throw new Error('engine missing');
		const tick = vi.spyOn(engine, 'tick');
		await controller.retryPlayback();

		expect(controller.playBlocked).toBe(false);
		expect(tick).toHaveBeenCalledWith(true);
		controller.detach();
	});

	it('clears the adapter error once the media is ready and drops a stale file on file_required', async () => {
		const { clock, session } = await hostRoom();
		const { controller, players } = harness(session, clock);
		controller.attach(fakeHost());
		await controller.syncSource(LOCAL_SOURCE);

		players[0]!.injectError('file_required', 'Choose a file');
		expect(controller.adapterError).toBe('file_required');
		expect(controller.localFile.status).toBe('none');

		players[0]!.setStatus('ready');
		expect(controller.adapterError).toBeNull();
		expect(controller.adapterErrorMessage).toBeNull();
		controller.detach();
	});

	it('reports a failed source publication instead of pretending the file is loading', async () => {
		const { clock, session } = await hostRoom();
		const { controller } = harness(session, clock);
		controller.attach(fakeHost());
		const sendCommand = vi.spyOn(session, 'sendCommand').mockResolvedValue({
			ok: false,
			code: 'not_ready'
		});

		expect(await controller.setSource(LOCAL_SOURCE)).toBe(false);
		expect(controller.localFile.errorCode).toBe('publish_failed');
		expect(sendCommand).toHaveBeenCalledTimes(1);
		controller.detach();
	});

	it('leaves the local file panel alone when a URL publication fails', async () => {
		const { clock, session } = await hostRoom();
		const { controller } = harness(session, clock);
		controller.attach(fakeHost());
		vi.spyOn(session, 'sendCommand').mockResolvedValue({ ok: false, code: 'not_ready' });
		const markError = vi.spyOn(controller.localFile, 'markError');

		expect(await controller.setSource(YOUTUBE_SOURCE)).toBe(false);

		expect(markError).not.toHaveBeenCalled();
		expect(controller.localFile.errorCode).toBeNull();
		controller.detach();
	});

	it('drives the display position from the room anchor and stops its ticker on detach', async () => {
		const { clock, session } = await hostRoom();
		const { controller } = harness(session, clock);
		controller.attach(fakeHost());
		await controller.syncSource(LOCAL_SOURCE);
		await controller.togglePlay();

		clock.advance(POSITION_TICK_MS);
		expect(Math.abs(controller.positionSec - POSITION_TICK_MS / 1000)).toBeLessThanOrEqual(0.05);

		controller.detach();
		clock.advance(POSITION_TICK_MS * 4);
		expect(controller.positionSec).toBe(0);

		session.destroy();
		await flushMicrotasks();
		expect(clock.pendingTimers()).toBe(0);
	});

	it('starts a single ticker on attach and removes it on detach', () => {
		const clock = new FakeClock();
		const server = new FakeTransportServer(clock);
		const transport = new FakeTransport(clock, { server, userId: HOST_ID });
		const session = new RoomSession({ transport, clock, userId: HOST_ID, nickname: 'Host' });
		const { controller } = harness(session, clock);
		const before = clock.pendingTimers();

		controller.attach(fakeHost());
		controller.attach(fakeHost());
		expect(clock.pendingTimers()).toBe(before + 1);

		controller.detach();
		expect(clock.pendingTimers()).toBe(before);
	});

	it('destroys the adapter, drops the resolver and the file selection on detach', async () => {
		const { clock, session } = await hostRoom();
		const { controller, players } = harness(session, clock);
		const setResolver = vi.spyOn(session, 'setLoadContextResolver');
		controller.attach(fakeHost());
		await controller.syncSource(LOCAL_SOURCE);
		const destroy = vi.spyOn(players[0]!, 'destroy');

		controller.detach();

		expect(destroy).toHaveBeenCalledTimes(1);
		expect(setResolver).toHaveBeenLastCalledWith(null);
		expect(controller.localFile.status).toBe('none');
		expect(controller.localFile.selection).toBeNull();
	});

	it('publishes the host file as the room source and loads it into the adapter', async () => {
		const { clock, transport, session, roomId } = await hostRoom();
		const { controller, players } = harness(session, clock);
		controller.attach(fakeHost());
		const applyCommand = vi.spyOn(transport, 'applyCommand');
		const file = mp4();

		await controller.localFile.select(file);
		await flushMicrotasks(40);

		const setSource = applyCommand.mock.calls.find((call) => call[2].type === 'set_source');
		expect(setSource?.[0]).toBe(roomId);
		expect(session.roomState?.source).toEqual({
			type: 'local_mp4',
			fingerprint: FINGERPRINT,
			name: 'movie.mp4',
			size: 16,
			durationSec: DURATION_SEC
		});
		// The room UI re-runs `syncSource` on every confirmed source change.
		await controller.syncSource(session.roomState?.source ?? null);
		expect(players[0]?.lastLoadContext?.file).toBe(file);
		controller.detach();
	});

	it('publishes a URL source in a room that has no engine yet', async () => {
		const { clock, transport, session, roomId } = await hostRoom();
		const { controller } = harness(session, clock);
		controller.attach(fakeHost());
		const applyCommand = vi.spyOn(transport, 'applyCommand');
		expect(session.engine).toBeNull();

		await controller.setSource(YOUTUBE_SOURCE);
		await flushMicrotasks(40);

		// The command needs an engine, but not a media adapter: transfers and source
		// changes are server-side and must work before anything is mounted.
		expect(session.engine).not.toBeNull();
		const setSource = applyCommand.mock.calls.find((call) => call[2].type === 'set_source');
		expect(setSource?.[0]).toBe(roomId);
		expect(session.roomState?.source).toEqual(YOUTUBE_SOURCE);
		controller.detach();
	});

	it('applies a guest file that matches the room source', async () => {
		const { clock, hostTransport, session, roomId } = await guestRoom();
		await hostTransport.applyCommand(roomId, 0, { type: 'set_source', source: LOCAL_SOURCE });
		await flushMicrotasks();
		const { controller } = harness(session, clock);
		controller.attach(fakeHost());
		await flushMicrotasks(40);
		const engine = session.engine;
		if (!engine) throw new Error('engine missing');
		const reloadSource = vi.spyOn(engine, 'reloadSource');
		const file = mp4();

		await controller.localFile.select(file);
		await flushMicrotasks();

		expect(controller.localFile.contextFor(LOCAL_SOURCE)?.file).toBe(file);
		expect(reloadSource).toHaveBeenCalled();
		controller.detach();
	});

	it('drops an adapter that finished creating after detach', async () => {
		const { clock, session } = await hostRoom();
		let release: (player: FakePlayer) => void = () => {};
		const controller = new RoomMediaController(session, {
			clock,
			createAdapter: () =>
				new Promise<FakePlayer>((resolve) => {
					release = resolve;
				}),
			computeFingerprint: () => Promise.resolve(FINGERPRINT),
			readDuration: () => Promise.resolve(DURATION_SEC)
		});
		controller.attach(fakeHost());
		const creating = controller.syncSource(YOUTUBE_SOURCE);
		controller.detach();
		const late = new FakePlayer(clock, { durationSec: DURATION_SEC });
		const destroy = vi.spyOn(late, 'destroy');
		release(late);
		await creating;

		expect(destroy).toHaveBeenCalledTimes(1);
	});

	it('publishes an idle presence when the stage detaches', async () => {
		const { clock, transport, session, roomId } = await hostRoom();
		await transport.applyCommand(roomId, 0, { type: 'set_source', source: LOCAL_SOURCE });
		await flushMicrotasks();
		const { controller, players } = harness(session, clock);
		controller.attach(fakeHost());
		await controller.syncSource(LOCAL_SOURCE);
		await flushMicrotasks();
		players[0]!.setStatus('playing');

		const presence = vi.spyOn(session, 'updateLocalPresence');
		controller.detach();

		expect(presence).toHaveBeenCalledWith({ fileStatus: 'none', playerStatus: 'idle' });
	});

	it('publishes presence only when the file or player status actually changes', async () => {
		const { clock, transport, session, roomId } = await hostRoom();
		await transport.applyCommand(roomId, 0, { type: 'set_source', source: LOCAL_SOURCE });
		await flushMicrotasks();
		const { controller, players } = harness(session, clock);
		const presence = vi.spyOn(session, 'updateLocalPresence');
		controller.attach(fakeHost());
		await flushMicrotasks(40);

		// No file chosen yet: a ready adapter says nothing about this participant's MP4.
		expect(presence).toHaveBeenCalledWith({ fileStatus: 'none', playerStatus: 'ready' });
		const calls = presence.mock.calls.length;
		players[0]!.setStatus('ready');
		expect(presence.mock.calls.length).toBe(calls);

		controller.localFile.markLoading();
		expect(presence).toHaveBeenLastCalledWith({ fileStatus: 'loading', playerStatus: 'ready' });
		controller.detach();
	});
});
