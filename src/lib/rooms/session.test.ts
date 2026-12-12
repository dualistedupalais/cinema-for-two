import { describe, expect, it } from 'vitest';
import type { Player, PlayerEventMap, PlayerStatus } from '../ports/player';
import { HOST_ABSENT_CLAIM_MS, RECONNECT_RETRY_MS, SNAPSHOT_POLL_MS } from '../protocol/constants';
import type { SnapshotResult, VideoSource } from '../protocol/schemas';
import { FakeClock } from '../testing/fake-clock';
import { FakeTransportServer, FakeTransport } from '../testing/fake-transport';
import { RoomSession } from './session.svelte';

const HOST_ID = '00000000-0000-4000-8000-0000000000a1';
const GUEST_ID = '00000000-0000-4000-8000-0000000000b2';

class FakePlayer implements Player {
	readonly capabilities = {
		softRate: true,
		timePrecisionSec: 0.01,
		hideNativeControls: true,
		reliableSeekEvent: true
	};
	status: PlayerStatus = 'idle';
	position = 0;
	duration: number | null = null;
	rate = 1;
	muted = false;
	volume = 1;
	private listeners = new Map<string, Set<(payload: unknown) => void>>();
	load(_source: VideoSource) {
		void _source;
		this.status = 'ready';
		this.emit('status', { status: 'ready' });
		return Promise.resolve();
	}
	play() {
		this.status = 'playing';
		this.emit('status', { status: 'playing' });
		this.emit('play', undefined);
		return Promise.resolve();
	}
	pause() {
		this.status = 'paused';
		this.emit('status', { status: 'paused' });
		this.emit('pause', undefined);
	}
	seek(positionSec: number) {
		this.position = positionSec;
		this.emit('seeked', { position: positionSec });
	}
	setRate(rate: number) {
		this.rate = rate;
	}
	setMuted(muted: boolean) {
		this.muted = muted;
	}
	setVolume(volume01: number) {
		this.volume = volume01;
	}
	getPosition() {
		return this.position;
	}
	getDuration() {
		return this.duration;
	}
	getStatus() {
		return this.status;
	}
	on<K extends keyof PlayerEventMap>(event: K, cb: (payload: PlayerEventMap[K]) => void) {
		const set = this.listeners.get(String(event)) ?? new Set();
		set.add(cb as unknown as (payload: unknown) => void);
		this.listeners.set(String(event), set);
		return () => {
			set.delete(cb as unknown as (payload: unknown) => void);
		};
	}
	destroy() {}
	private emit(event: string, payload: unknown) {
		for (const cb of this.listeners.get(event) ?? []) cb(payload);
	}
}

async function flushMicrotasks(turns = 12): Promise<void> {
	for (let turn = 0; turn < turns; turn += 1) await Promise.resolve();
}

async function joinedGuestSession() {
	const clock = new FakeClock();
	const server = new FakeTransportServer(clock);
	const hostTransport = new FakeTransport(clock, { server, userId: HOST_ID });
	const hostRoom = await hostTransport.createRoom({
		title: 'Test',
		nickname: 'Host',
		maxParticipants: 8
	});
	if (!('roomId' in hostRoom)) throw new Error('create failed');
	const guestTransport = new FakeTransport(clock, { server, userId: GUEST_ID });
	const session = new RoomSession({
		transport: guestTransport,
		clock,
		player: new FakePlayer(),
		userId: GUEST_ID,
		nickname: 'Guest'
	});
	await session.joinByToken({ token: hostRoom.joinToken });
	return { clock, server, hostTransport, hostRoom, guestTransport, session };
}

describe('RoomSession (FakeTransport)', () => {
	it('joins by token via subscribe-buffer-snapshot flow and reaches online', async () => {
		const clock = new FakeClock();
		const server = new FakeTransportServer(clock);
		const hostTransport = new FakeTransport(clock, { server, userId: HOST_ID });
		const hostRoom = await hostTransport.createRoom({
			title: 'Test',
			nickname: 'Host',
			maxParticipants: 8
		});
		if (!('roomId' in hostRoom)) throw new Error('create failed');

		const guestTransport = new FakeTransport(clock, { server, userId: GUEST_ID });
		const session = new RoomSession({
			transport: guestTransport,
			clock,
			player: new FakePlayer(),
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
			title: 'Test',
			nickname: 'Host',
			maxParticipants: 8
		});
		if (!('roomId' in hostRoom)) throw new Error('create failed');
		const guestTransport = new FakeTransport(clock, { server, userId: GUEST_ID });
		const guestSession = new RoomSession({
			transport: guestTransport,
			clock,
			player: new FakePlayer(),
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

	it('moves to closed on room_not_found', async () => {
		const clock = new FakeClock();
		const server = new FakeTransportServer(clock);
		const transport = new FakeTransport(clock, { server, userId: GUEST_ID });
		const session = new RoomSession({
			transport,
			clock,
			player: new FakePlayer(),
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
			title: 'Test',
			nickname: 'Host',
			maxParticipants: 8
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
			player: new FakePlayer(),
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

	it('re-enters through subscribe → snapshot after a channel drop', async () => {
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

	it('closes the session when the snapshot poll reports room_not_found', async () => {
		const { clock, server, hostRoom, session } = await joinedGuestSession();

		server.rooms.delete(hostRoom.roomId);
		expect(session.status).toBe('online');

		clock.advance(SNAPSHOT_POLL_MS);
		await flushMicrotasks();

		expect(session.status).toBe('closed');
		expect(session.errorCode).toBe('room_not_found');
	});

	it('claims host after the host is absent longer than HOST_ABSENT_CLAIM_MS', async () => {
		const { clock, server, hostRoom, session } = await joinedGuestSession();
		const room = server.rooms.get(hostRoom.roomId);
		if (!room) throw new Error('room missing');
		room.members.delete(HOST_ID);

		clock.advance(HOST_ABSENT_CLAIM_MS);
		await flushMicrotasks();

		expect(session.isHost).toBe(true);
		expect(session.roomState?.hostId).toBe(GUEST_ID);
	});
});
