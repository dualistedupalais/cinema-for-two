import { describe, expect, it, vi } from 'vitest';
import {
	HOST_ABSENT_CLAIM_MS,
	HOST_ABSENT_SERVER_MS,
	PROTOCOL_VERSION,
	RECONNECT_RETRY_MS,
	SNAPSHOT_POLL_MS
} from '../protocol/constants';
import type { SnapshotResult } from '../protocol/schemas';
import { FakeClock } from '../testing/fake-clock';
import { FakePlayer } from '../testing/fake-player';
import { FakeTransportServer, FakeTransport } from '../testing/fake-transport';
import { RoomSession } from './session.svelte';

const HOST_ID = '00000000-0000-4000-8000-0000000000a1';
const GUEST_ID = '00000000-0000-4000-8000-0000000000b2';

async function flushMicrotasks(turns = 12): Promise<void> {
	for (let turn = 0; turn < turns; turn += 1) await Promise.resolve();
}

async function joinedGuestSession(onError?: (error: unknown) => void) {
	const clock = new FakeClock();
	const server = new FakeTransportServer(clock);
	const hostTransport = new FakeTransport(clock, { server, userId: HOST_ID });
	const hostRoom = await hostTransport.createRoom({ nickname: 'Host' });
	if (!('roomId' in hostRoom)) throw new Error('create failed');
	const guestTransport = new FakeTransport(clock, { server, userId: GUEST_ID });
	const player = new FakePlayer(clock);
	const session = new RoomSession({
		transport: guestTransport,
		clock,
		player,
		userId: GUEST_ID,
		nickname: 'Guest',
		onError
	});
	await session.joinByToken({ token: hostRoom.joinToken });
	return { clock, server, hostTransport, hostRoom, guestTransport, session, player };
}

const LOCAL_SOURCE = {
	type: 'local_mp4',
	fingerprint: 'b'.repeat(64),
	name: 'movie.mp4',
	size: 2048,
	durationSec: 90
} as const;

describe('RoomSession (FakeTransport)', () => {
	it('joins by token via subscribe-buffer-snapshot flow and reaches online', async () => {
		const clock = new FakeClock();
		const server = new FakeTransportServer(clock);
		const hostTransport = new FakeTransport(clock, { server, userId: HOST_ID });
		const hostRoom = await hostTransport.createRoom({
			nickname: 'Host'
		});
		if (!('roomId' in hostRoom)) throw new Error('create failed');

		const guestTransport = new FakeTransport(clock, { server, userId: GUEST_ID });
		const session = new RoomSession({
			transport: guestTransport,
			clock,
			player: new FakePlayer(clock),
			userId: GUEST_ID,
			nickname: 'Guest'
		});

		const result = await session.joinByToken({ token: hostRoom.joinToken });
		expect('ok' in result && result.ok === false).toBe(false);
		expect(session.status).toBe('online');
		expect(session.roomId).toBe(hostRoom.roomId);
		expect(session.roomState?.version).toBe(0);
	});

	it('applies remote host command after joining', async () => {
		const clock = new FakeClock();
		const server = new FakeTransportServer(clock);
		const hostTransport = new FakeTransport(clock, { server, userId: HOST_ID });
		const hostRoom = await hostTransport.createRoom({
			nickname: 'Host'
		});
		if (!('roomId' in hostRoom)) throw new Error('create failed');
		const guestTransport = new FakeTransport(clock, { server, userId: GUEST_ID });
		const guestSession = new RoomSession({
			transport: guestTransport,
			clock,
			player: new FakePlayer(clock),
			userId: GUEST_ID,
			nickname: 'Guest'
		});
		await guestSession.joinByToken({ token: hostRoom.joinToken });

		const res = await hostTransport.applyCommand(hostRoom.roomId, hostRoom.state.version, {
			type: 'pause',
			position: 5
		});
		expect(res.ok).toBe(true);
		await Promise.resolve();
		expect(guestSession.roomState?.status).toBe('paused');
		expect(guestSession.roomState?.anchorPosition).toBe(5);
	});

	it('shares the host-managed queue with the guest and promotes items on play_next', async () => {
		const { clock, server, hostTransport, hostRoom, session, guestTransport } =
			await joinedGuestSession();
		const queued = { type: 'youtube' as const, videoId: 'aaaaaaaaaaa' };

		const added = await hostTransport.applyCommand(hostRoom.roomId, 0, {
			type: 'queue_add',
			source: queued
		});
		expect(added.ok).toBe(true);
		await flushMicrotasks();
		expect(session.roomState?.queue).toEqual([queued]);

		// A fresh client restores the queue from the snapshot, not from tab memory.
		const secondTransport = new FakeTransport(clock, { server, userId: GUEST_ID });
		const second = new RoomSession({
			transport: secondTransport,
			clock,
			player: new FakePlayer(clock),
			userId: GUEST_ID,
			nickname: 'Guest'
		});
		await second.joinByToken({ token: hostRoom.joinToken });
		expect(second.roomState?.queue).toEqual([queued]);

		const guestAttempt = await guestTransport.applyCommand(hostRoom.roomId, 1, {
			type: 'queue_remove',
			index: 0
		});
		expect(guestAttempt.ok).toBe(false);
		if (!guestAttempt.ok) expect(guestAttempt.code).toBe('not_host');

		const played = await hostTransport.applyCommand(hostRoom.roomId, 1, {
			type: 'queue_play_next'
		});
		expect(played.ok).toBe(true);
		await flushMicrotasks();
		expect(session.roomState?.source).toEqual(queued);
		expect(session.roomState?.status).toBe('playing');
		expect(session.roomState?.queue).toEqual([]);
		second.destroy();
		session.destroy();
	});

	it('moves to closed on room_not_found', async () => {
		const clock = new FakeClock();
		const server = new FakeTransportServer(clock);
		const transport = new FakeTransport(clock, { server, userId: GUEST_ID });
		const session = new RoomSession({
			transport,
			clock,
			player: new FakePlayer(clock),
			userId: GUEST_ID,
			nickname: 'Guest'
		});
		const result = await session.joinByToken({ token: '00000000000000000000000000000000' });
		expect('ok' in result && result.ok === false).toBe(true);
		expect(session.status).toBe('closed');
	});

	it('buffers state events that arrive during the snapshot request and applies them by version', async () => {
		const clock = new FakeClock();
		const server = new FakeTransportServer(clock);
		const hostTransport = new FakeTransport(clock, { server, userId: HOST_ID });
		const hostRoom = await hostTransport.createRoom({
			nickname: 'Host'
		});
		if (!('roomId' in hostRoom)) throw new Error('create failed');

		const guestTransport = new FakeTransport(clock, { server, userId: GUEST_ID });
		const originalSnapshot = guestTransport.getSnapshot.bind(guestTransport);
		let releaseGate!: () => void;
		const gate = new Promise<void>((resolve) => {
			releaseGate = resolve;
		});
		let snapshotCalled!: () => void;
		const called = new Promise<void>((resolve) => {
			snapshotCalled = resolve;
		});
		guestTransport.getSnapshot = (roomId) => {
			const captured: Promise<SnapshotResult> = originalSnapshot(roomId);
			snapshotCalled();
			return gate.then(() => captured);
		};

		const applied: number[] = [];
		const session = new RoomSession({
			transport: guestTransport,
			clock,
			player: new FakePlayer(clock),
			userId: GUEST_ID,
			nickname: 'Guest',
			onStateApplied: (state) => applied.push(state.version)
		});
		const joinPromise = session.joinByToken({ token: hostRoom.joinToken });
		await called;

		const hostResult = await hostTransport.applyCommand(hostRoom.roomId, 0, {
			type: 'pause',
			position: 7
		});
		expect(hostResult.ok).toBe(true);
		expect(applied).toEqual([]);

		releaseGate();
		await joinPromise;

		expect(session.status).toBe('online');
		expect(applied).toEqual([0, 1]);
		expect(session.roomState?.version).toBe(1);
		expect(session.roomState?.anchorPosition).toBe(7);
	});

	it('catches up with a snapshot after a lost broadcast', async () => {
		const { clock, server, hostTransport, hostRoom, session } = await joinedGuestSession();
		server.faults = { lossRate: 1, random: () => 0 };

		const hostResult = await hostTransport.applyCommand(hostRoom.roomId, 0, {
			type: 'pause',
			position: 9
		});
		expect(hostResult.ok).toBe(true);
		expect(session.roomState?.version).toBe(0);

		server.faults = {};
		clock.advance(SNAPSHOT_POLL_MS);
		await flushMicrotasks();

		expect(session.roomState?.version).toBe(1);
		expect(session.roomState?.anchorPosition).toBe(9);
	});

	it('re-enters through subscribe -> snapshot after a channel drop', async () => {
		const { clock, hostTransport, hostRoom, guestTransport, session } = await joinedGuestSession();
		guestTransport.simulateDrop();
		expect(session.status).toBe('reconnecting');

		const hostResult = await hostTransport.applyCommand(hostRoom.roomId, 0, {
			type: 'seek',
			position: 21
		});
		expect(hostResult.ok).toBe(true);
		expect(session.roomState?.version).toBe(0);

		clock.advance(RECONNECT_RETRY_MS);
		await flushMicrotasks();

		expect(session.status).toBe('online');
		expect(session.roomState?.version).toBe(1);
		expect(session.roomState?.anchorPosition).toBe(21);
	});

	it('backs off repeated recovery attempts instead of retrying every second', async () => {
		const { clock, guestTransport, session } = await joinedGuestSession();
		const connect = vi.spyOn(guestTransport, 'connect').mockRejectedValue(new Error('down'));

		guestTransport.simulateDrop();
		clock.advance(RECONNECT_RETRY_MS);
		await flushMicrotasks();
		expect(connect).toHaveBeenCalledTimes(1);

		// The second delay is at least 2x the base minus jitter, so one base interval is short.
		clock.advance(RECONNECT_RETRY_MS);
		await flushMicrotasks();
		expect(connect).toHaveBeenCalledTimes(1);

		clock.advance(RECONNECT_RETRY_MS);
		await flushMicrotasks();
		expect(connect).toHaveBeenCalledTimes(2);

		session.destroy();
		await flushMicrotasks();
	});

	it('skips the entry clock burst on recovery when an estimate already exists', async () => {
		const { clock, guestTransport, session } = await joinedGuestSession();
		const samples = vi.spyOn(guestTransport, 'serverTimeMs');

		guestTransport.simulateDrop();
		clock.advance(RECONNECT_RETRY_MS);
		await flushMicrotasks();

		expect(session.status).toBe('online');
		expect(samples).not.toHaveBeenCalled();
	});

	it('closes the guest session on the closed broadcast', async () => {
		const { clock, server, hostRoom, guestTransport, session } = await joinedGuestSession();
		const notices: string[] = [];
		session.setNoticeHandler((notice) => notices.push(notice));
		const snapshotSpy = vi.spyOn(guestTransport, 'getSnapshot');
		server.publishClosed(hostRoom.roomId, { v: PROTOCOL_VERSION });
		await flushMicrotasks();

		expect(session.status).toBe('closed');
		expect(session.errorCode).toBe('room_closed');
		expect(notices).toEqual(['room_closed']);

		// Stop polling: advancing the snapshot timer must not do any more work.
		clock.advance(SNAPSHOT_POLL_MS);
		await flushMicrotasks();
		expect(snapshotSpy).not.toHaveBeenCalled();
	});

	it('lets only the host close the room through closeRoom', async () => {
		const clock = new FakeClock();
		const server = new FakeTransportServer(clock);
		const hostTransport = new FakeTransport(clock, { server, userId: HOST_ID });
		const hostSession = new RoomSession({
			transport: hostTransport,
			clock,
			player: new FakePlayer(clock),
			userId: HOST_ID,
			nickname: 'Host'
		});
		const hostRoom = await hostSession.createRoom({});
		if (!('roomId' in hostRoom)) throw new Error('create failed');

		const guestTransport = new FakeTransport(clock, { server, userId: GUEST_ID });
		const guestSession = new RoomSession({
			transport: guestTransport,
			clock,
			player: new FakePlayer(clock),
			userId: GUEST_ID,
			nickname: 'Guest'
		});
		await guestSession.joinByToken({ token: hostRoom.joinToken });

		await expect(guestSession.closeRoom()).resolves.toMatchObject({
			ok: false,
			code: 'not_host'
		});
		expect(server.rooms.has(hostRoom.roomId)).toBe(true);

		await expect(hostSession.closeRoom()).resolves.toEqual({ ok: true });
		await flushMicrotasks();
		expect(server.rooms.has(hostRoom.roomId)).toBe(false);
		expect(guestSession.status).toBe('closed');
	});

	it('closes the session when the snapshot poll reports room_not_found', async () => {
		const { clock, server, hostRoom, session } = await joinedGuestSession();

		server.rooms.delete(hostRoom.roomId);
		expect(session.status).toBe('online');

		clock.advance(SNAPSHOT_POLL_MS);
		await flushMicrotasks();

		expect(session.status).toBe('closed');
		expect(session.errorCode).toBe('room_not_found');
	});

	it('claims host only after host presence is lost longer than HOST_ABSENT_SERVER_MS', async () => {
		const { clock, server, hostTransport, hostRoom, session } = await joinedGuestSession();
		await hostTransport.connect(hostRoom.roomId);
		await hostTransport.trackPresence({
			v: PROTOCOL_VERSION,
			nickname: 'Host',
			joinedAtMs: 0,
			fileStatus: 'none',
			playerStatus: 'idle'
		});
		await flushMicrotasks();
		expect(session.hostPresent).toBe(true);
		expect(session.presence[HOST_ID]?.nickname).toBe('Host');

		// A present host is never replaced, even after the absence timeout.
		clock.advance(HOST_ABSENT_CLAIM_MS);
		await flushMicrotasks();
		expect(session.isHost).toBe(false);

		await hostTransport.disconnect();
		await flushMicrotasks();
		expect(session.hostPresent).toBe(false);

		const room = server.rooms.get(hostRoom.roomId);
		if (!room) throw new Error('room missing');
		room.members.delete(HOST_ID);

		clock.advance(HOST_ABSENT_SERVER_MS);
		await flushMicrotasks();

		expect(session.isHost).toBe(true);
		expect(session.roomState?.hostId).toBe(GUEST_ID);
	});

	it('does not report online when the channel dies during the entry snapshot', async () => {
		const clock = new FakeClock();
		const server = new FakeTransportServer(clock);
		const hostTransport = new FakeTransport(clock, { server, userId: HOST_ID });
		const hostRoom = await hostTransport.createRoom({
			nickname: 'Host'
		});
		if (!('roomId' in hostRoom)) throw new Error('create failed');

		const guestTransport = new FakeTransport(clock, { server, userId: GUEST_ID });
		const originalSnapshot = guestTransport.getSnapshot.bind(guestTransport);
		guestTransport.getSnapshot = async (roomId) => {
			guestTransport.simulateDrop();
			return originalSnapshot(roomId);
		};
		const session = new RoomSession({
			transport: guestTransport,
			clock,
			player: new FakePlayer(clock),
			userId: GUEST_ID,
			nickname: 'Guest'
		});

		await session.joinByToken({ token: hostRoom.joinToken });
		expect(session.status).toBe('reconnecting');

		guestTransport.getSnapshot = originalSnapshot;
		clock.advance(RECONNECT_RETRY_MS);
		await flushMicrotasks();
		expect(session.status).toBe('online');
	});

	it('re-enters after consecutive snapshot failures', async () => {
		const { clock, guestTransport, session } = await joinedGuestSession();
		const originalSnapshot = guestTransport.getSnapshot.bind(guestTransport);
		guestTransport.getSnapshot = () => Promise.reject(new Error('snapshot failed'));

		clock.advance(SNAPSHOT_POLL_MS);
		await flushMicrotasks();
		clock.advance(SNAPSHOT_POLL_MS);
		await flushMicrotasks();
		expect(session.status).toBe('reconnecting');

		guestTransport.getSnapshot = originalSnapshot;
		clock.advance(RECONNECT_RETRY_MS);
		await flushMicrotasks();
		expect(session.status).toBe('online');
	});

	it('leaves the joining state when the join RPC throws', async () => {
		const clock = new FakeClock();
		const server = new FakeTransportServer(clock);
		const transport = new FakeTransport(clock, { server, userId: GUEST_ID });
		transport.joinRoom = () => Promise.reject(new Error('network'));
		const session = new RoomSession({
			transport,
			clock,
			player: new FakePlayer(clock),
			userId: GUEST_ID,
			nickname: 'Guest'
		});

		await expect(
			session.joinByToken({ token: '00000000000000000000000000000000' })
		).rejects.toThrow('network');
		expect(session.status).toBe('idle');
		expect(session.errorCode).toBe('connection_failed');
	});

	it('closes when re-entry is denied and ignores a stale snapshot that resolves later', async () => {
		const { clock, guestTransport, session } = await joinedGuestSession();
		const roomId = session.roomId;
		if (!roomId) throw new Error('room missing');
		const originalSnapshot = guestTransport.getSnapshot.bind(guestTransport);
		const valid = await originalSnapshot(roomId);
		let release!: () => void;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		let calls = 0;
		guestTransport.getSnapshot = () => {
			calls += 1;
			if (calls === 1) return gate.then(() => valid);
			return Promise.resolve({ ok: false, code: 'not_member', serverNowMs: clock.mono() });
		};
		guestTransport.connect = () => Promise.reject(new Error('channel denied'));

		// A poll is in flight when the channel drops and recovery is denied.
		clock.advance(SNAPSHOT_POLL_MS);
		await flushMicrotasks();
		expect(calls).toBe(1);

		guestTransport.simulateDrop();
		clock.advance(RECONNECT_RETRY_MS);
		await flushMicrotasks();

		expect(session.status).toBe('closed');
		expect(session.errorCode).toBe('not_member');

		release();
		await flushMicrotasks();
		expect(session.status).toBe('closed');
		expect(session.engine).toBeNull();
	});

	it('resends the last local presence on re-entry', async () => {
		const { clock, guestTransport, session } = await joinedGuestSession();
		const roomId = session.roomId;
		if (!roomId) throw new Error('room missing');

		session.updateLocalPresence({ fileStatus: 'ready', playerStatus: 'paused' });
		await flushMicrotasks();
		expect(guestTransport.presenceFor(roomId)?.fileStatus).toBe('ready');

		guestTransport.simulateDrop();
		// The lost channel also loses server-side presence; only re-tracking restores it.
		expect(guestTransport.presenceFor(roomId)).toBeNull();
		clock.advance(RECONNECT_RETRY_MS);
		await flushMicrotasks();

		expect(session.status).toBe('online');
		expect(guestTransport.presenceFor(roomId)).toMatchObject({
			fileStatus: 'ready',
			playerStatus: 'paused'
		});
	});

	it('does not carry cached presence into another room', async () => {
		const { hostTransport, guestTransport, session } = await joinedGuestSession();
		session.updateLocalPresence({ fileStatus: 'ready', playerStatus: 'paused' });
		await flushMicrotasks();

		const second = await hostTransport.createRoom({
			nickname: 'Host'
		});
		if (!('roomId' in second)) throw new Error('create failed');
		await session.joinByToken({ token: second.joinToken });

		expect(session.status).toBe('online');
		expect(guestTransport.presenceFor(second.roomId)?.fileStatus).toBe('none');
		expect(guestTransport.presenceFor(second.roomId)?.playerStatus).toBe('idle');
	});

	it('records a player error instead of throwing on a background apply failure', async () => {
		const onError = vi.fn();
		const { hostTransport, hostRoom, session } = await joinedGuestSession(onError);
		const engine = session.engine;
		if (!engine) throw new Error('engine missing');
		vi.spyOn(engine, 'applyState').mockRejectedValue(new Error('player disposed'));

		const hostResult = await hostTransport.applyCommand(hostRoom.roomId, 0, {
			type: 'pause',
			position: 3
		});
		expect(hostResult.ok).toBe(true);
		await flushMicrotasks();

		expect(session.status).toBe('online');
		expect(session.errorCode).toBe('player_error');
		expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'player disposed' }));
	});

	it('stops timers, subscriptions, and the engine on destroy', async () => {
		const { clock, hostTransport, hostRoom, guestTransport, session } = await joinedGuestSession();
		expect(clock.pendingTimers()).toBeGreaterThan(0);
		const versionBefore = session.roomState?.version;

		session.destroy();
		await flushMicrotasks();

		expect(clock.pendingTimers()).toBe(0);
		expect(session.engine).toBeNull();
		expect(guestTransport.status).toBe('closed');

		guestTransport.simulateDrop();
		const hostResult = await hostTransport.applyCommand(hostRoom.roomId, versionBefore ?? 0, {
			type: 'pause',
			position: 4
		});
		expect(hostResult.ok).toBe(true);
		await flushMicrotasks();

		expect(session.status).toBe('closed');
		expect(session.roomState?.version).toBe(versionBefore);
	});

	it('enters the room without a player and attaches one later', async () => {
		const clock = new FakeClock();
		const server = new FakeTransportServer(clock);
		const hostTransport = new FakeTransport(clock, { server, userId: HOST_ID });
		const hostRoom = await hostTransport.createRoom({
			nickname: 'Host'
		});
		if (!('roomId' in hostRoom)) throw new Error('create failed');

		const guestTransport = new FakeTransport(clock, { server, userId: GUEST_ID });
		const session = new RoomSession({
			transport: guestTransport,
			clock,
			userId: GUEST_ID,
			nickname: 'Guest'
		});

		const joined = await session.joinByToken({ token: hostRoom.joinToken });
		expect('roomId' in joined).toBe(true);
		expect(session.status).toBe('online');
		expect(session.engine).toBeNull();

		const setSource = await hostTransport.applyCommand(hostRoom.roomId, 0, {
			type: 'set_source',
			source: { type: 'youtube', videoId: 'abcdefghijk' }
		});
		expect(setSource.ok).toBe(true);
		await flushMicrotasks();
		expect(session.roomState?.source?.type).toBe('youtube');

		const player = new FakePlayer(clock);
		session.setPlayer(player);
		expect(session.engine).not.toBeNull();

		const play = await hostTransport.applyCommand(hostRoom.roomId, 1, {
			type: 'play',
			position: 0
		});
		expect(play.ok).toBe(true);
		await flushMicrotasks();

		expect(player.getStatus()).toBe('playing');
	});

	it('marks the session reconnecting as soon as the browser goes offline and recovers online', async () => {
		const { clock, session } = await joinedGuestSession();

		session.handleOffline();
		expect(session.status).toBe('reconnecting');

		session.handleOnline();
		clock.advance(RECONNECT_RETRY_MS);
		await flushMicrotasks();

		expect(session.status).toBe('online');
	});

	it('re-reads the snapshot when a hidden tab becomes visible again', async () => {
		const { session, guestTransport } = await joinedGuestSession();
		const snapshot = vi.spyOn(guestTransport, 'getSnapshot');
		vi.stubGlobal('document', { visibilityState: 'visible' });
		try {
			session.handleVisibilityChange();
			await flushMicrotasks();
			expect(snapshot).toHaveBeenCalledTimes(1);
			expect(session.status).toBe('online');
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it('does a full re-entry when a tab becomes visible while the transport is down', async () => {
		const { clock, session } = await joinedGuestSession();
		session.handleOffline();
		expect(session.status).toBe('reconnecting');

		vi.stubGlobal('document', { visibilityState: 'visible' });
		try {
			session.handleVisibilityChange();
			clock.advance(RECONNECT_RETRY_MS);
			await flushMicrotasks();
			expect(session.status).toBe('online');
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it('turns an engine queue rejection into a typed command failure', async () => {
		const { session } = await joinedGuestSession();
		const engine = session.engine;
		if (!engine) throw new Error('engine missing');
		vi.spyOn(engine, 'enqueue').mockRejectedValue(new Error('boom'));

		await expect(session.sendCommand({ type: 'pause', position: 1 })).resolves.toEqual({
			ok: false,
			code: 'command_failed'
		});
	});

	it('waits for a background state apply before enqueuing a command', async () => {
		const { hostTransport, hostRoom, session } = await joinedGuestSession();
		const engine = session.engine;
		if (!engine) throw new Error('engine missing');
		let release!: () => void;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		vi.spyOn(engine, 'applyState').mockReturnValue(gate);
		const enqueue = vi.spyOn(engine, 'enqueue');

		const hostResult = await hostTransport.applyCommand(hostRoom.roomId, 0, {
			type: 'pause',
			position: 3
		});
		expect(hostResult.ok).toBe(true);

		const sent = session.sendCommand({ type: 'pause', position: 3 });
		await flushMicrotasks();
		expect(enqueue).not.toHaveBeenCalled();

		release();
		await sent;
		expect(enqueue).toHaveBeenCalledTimes(1);

		session.destroy();
		await flushMicrotasks();
	});

	it('leaves and closes locally when pagehide is not restorable from bfcache', async () => {
		const { clock, session, guestTransport } = await joinedGuestSession();
		const leave = vi.spyOn(guestTransport, 'leaveRoom');

		session.handlePageHide({ persisted: true } as PageTransitionEvent);
		await flushMicrotasks();
		expect(leave).not.toHaveBeenCalled();

		session.handlePageHide({ persisted: false } as PageTransitionEvent);
		await flushMicrotasks();
		expect(leave).toHaveBeenCalledTimes(1);
		// The membership is gone: a surviving page must not report not_member on the next poll.
		expect(session.status).toBe('closed');
		expect(session.errorCode).toBeNull();

		clock.advance(SNAPSHOT_POLL_MS);
		await flushMicrotasks();
		expect(session.errorCode).toBeNull();
	});

	it('applies a load-context resolver set before the player is attached', async () => {
		const clock = new FakeClock();
		const server = new FakeTransportServer(clock);
		const hostTransport = new FakeTransport(clock, { server, userId: HOST_ID });
		const hostRoom = await hostTransport.createRoom({
			nickname: 'Host'
		});
		if (!('roomId' in hostRoom)) throw new Error('create failed');
		const guestTransport = new FakeTransport(clock, { server, userId: GUEST_ID });
		const session = new RoomSession({
			transport: guestTransport,
			clock,
			userId: GUEST_ID,
			nickname: 'Guest'
		});
		await session.joinByToken({ token: hostRoom.joinToken });
		expect(session.engine).toBeNull();

		const file = new File(['x'], 'movie.mp4', { type: 'video/mp4' });
		session.setLoadContextResolver(() => ({ file }));

		const setSource = await hostTransport.applyCommand(hostRoom.roomId, 0, {
			type: 'set_source',
			source: LOCAL_SOURCE
		});
		expect(setSource.ok).toBe(true);
		await flushMicrotasks();

		const player = new FakePlayer(clock);
		session.setPlayer(player);
		await flushMicrotasks();

		expect(player.calls.load).toBe(1);
		expect(player.lastLoadContext?.file).toBe(file);
	});

	it('forwards a load-context resolver set after the player is attached', async () => {
		const { hostTransport, hostRoom, session, player } = await joinedGuestSession();
		const file = new File(['x'], 'movie.mp4', { type: 'video/mp4' });
		session.setLoadContextResolver(() => ({ file }));

		const setSource = await hostTransport.applyCommand(hostRoom.roomId, 0, {
			type: 'set_source',
			source: LOCAL_SOURCE
		});
		expect(setSource.ok).toBe(true);
		await flushMicrotasks();

		expect(player.calls.load).toBe(1);
		expect(player.lastLoadContext?.file).toBe(file);
	});

	it('dispatches a command without an attached adapter', async () => {
		const clock = new FakeClock();
		const server = new FakeTransportServer(clock);
		const hostTransport = new FakeTransport(clock, { server, userId: HOST_ID });
		const hostRoom = await hostTransport.createRoom({
			nickname: 'Host'
		});
		if (!('roomId' in hostRoom)) throw new Error('create failed');
		const guestTransport = new FakeTransport(clock, { server, userId: GUEST_ID });
		const session = new RoomSession({
			transport: guestTransport,
			clock,
			userId: GUEST_ID,
			nickname: 'Guest'
		});
		await session.joinByToken({ token: hostRoom.joinToken });
		expect(session.engine).toBeNull();

		// `transfer_host` and `set_source` are server-side: they must not need a mounted player.
		expect(await session.sendCommand({ type: 'transfer_host', userId: GUEST_ID })).toEqual({
			ok: true
		});
		expect(session.engine).not.toBeNull();
		session.destroy();
		await flushMicrotasks();
	});

	it('dispatches an accepted host command through the engine', async () => {
		const clock = new FakeClock();
		const server = new FakeTransportServer(clock);
		const transport = new FakeTransport(clock, { server, userId: HOST_ID });
		const session = new RoomSession({
			transport,
			clock,
			player: new FakePlayer(clock),
			userId: HOST_ID,
			nickname: 'Host'
		});
		const created = await session.createRoom({});
		if (!('roomId' in created)) throw new Error('create failed');

		const applyCommand = vi.spyOn(transport, 'applyCommand');
		const result = await session.sendCommand({ type: 'play', position: 0 });

		expect(result).toEqual({ ok: true });
		expect(applyCommand).toHaveBeenCalledWith(created.roomId, 0, { type: 'play', position: 0 });
		session.destroy();
		await flushMicrotasks();
	});

	it('keeps chat ephemeral: one copy per message and no replay after re-entry', async () => {
		const { clock, guestTransport, session } = await joinedGuestSession();

		const result = await session.sendChat('  Привет  ');
		await flushMicrotasks();
		expect(result).toMatchObject({ ok: true });
		// FakeTransport echoes to the sender like any other client; the store dedupes by id.
		expect(session.chat.messages.map((message) => message.text)).toEqual(['Привет']);

		guestTransport.simulateDrop();
		clock.advance(RECONNECT_RETRY_MS);
		await flushMicrotasks();

		expect(session.status).toBe('online');
		expect(session.chat.messages).toHaveLength(1);
		session.destroy();
		await flushMicrotasks();
	});

	it('starts the chat buffer empty in a different room', async () => {
		const { hostTransport, session } = await joinedGuestSession();
		await session.sendChat('Старая комната');
		await flushMicrotasks();

		const second = await hostTransport.createRoom({
			nickname: 'Host'
		});
		if (!('roomId' in second)) throw new Error('create failed');
		await session.joinByToken({ token: second.joinToken });

		expect(session.chat.messages).toHaveLength(0);
		session.destroy();
		await flushMicrotasks();
	});

	it('notes a participant joining and leaving exactly once', async () => {
		const { hostRoom, hostTransport, session } = await joinedGuestSession();
		const systems = () =>
			session.chat.entries.flatMap((entry) => (entry.kind === 'system' ? [entry] : []));
		// Entry seeded the roster silently: the guest is alone and sees no history.
		expect(systems()).toHaveLength(0);

		await hostTransport.connect(hostRoom.roomId);
		await hostTransport.trackPresence({
			v: PROTOCOL_VERSION,
			nickname: 'Host',
			joinedAtMs: 0,
			fileStatus: 'none',
			playerStatus: 'idle'
		});
		await flushMicrotasks();
		// A repeated roster sync is not a new transition.
		await hostTransport.trackPresence({
			v: PROTOCOL_VERSION,
			nickname: 'Host',
			joinedAtMs: 0,
			fileStatus: 'ready',
			playerStatus: 'playing'
		});
		await flushMicrotasks();

		expect(systems().map((entry) => [entry.event, entry.nickname])).toEqual([['joined', 'Host']]);

		await hostTransport.disconnect();
		await flushMicrotasks();

		expect(systems().map((entry) => entry.event)).toEqual(['joined', 'left']);
		// System notices never count as wire messages.
		expect(session.chat.messages).toHaveLength(0);
		session.destroy();
		await flushMicrotasks();
	});

	it('notes a host transfer once and does not replay notices after a reconnect', async () => {
		const { clock, guestTransport, hostRoom, hostTransport, session } = await joinedGuestSession();
		await hostTransport.connect(hostRoom.roomId);
		await hostTransport.trackPresence({
			v: PROTOCOL_VERSION,
			nickname: 'Host',
			joinedAtMs: 0,
			fileStatus: 'none',
			playerStatus: 'idle'
		});
		await flushMicrotasks();

		const transfer = await hostTransport.applyCommand(hostRoom.roomId, 0, {
			type: 'transfer_host',
			userId: GUEST_ID
		});
		expect(transfer.ok).toBe(true);
		await flushMicrotasks();

		const hostChanges = () =>
			session.chat.entries.filter(
				(entry) => entry.kind === 'system' && entry.event === 'host_changed'
			);
		expect(hostChanges()).toHaveLength(1);
		expect(hostChanges()[0]).toMatchObject({ nickname: 'Guest' });
		const beforeReconnect = session.chat.entries.length;

		guestTransport.simulateDrop();
		clock.advance(RECONNECT_RETRY_MS);
		await flushMicrotasks();

		expect(session.status).toBe('online');
		// The reseed after a reconnect is silent: no join/leave/host replay.
		expect(session.chat.entries).toHaveLength(beforeReconnect);
		session.destroy();
		await flushMicrotasks();
	});
});
