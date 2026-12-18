import { describe, expect, it } from 'vitest';
import type { StateEvent } from '../protocol/schemas';
import { FakeClock } from './fake-clock';
import { FakeTransport, FakeTransportServer } from './fake-transport';

const userId = '00000000-0000-4000-8000-000000000001';

async function flush(): Promise<void> {
	for (let i = 0; i < 8; i += 1) await Promise.resolve();
}

describe('FakeTransport deterministic delivery', () => {
	it('delivers at zero latency without temporal-dead-zone errors', async () => {
		const clock = new FakeClock();
		const transport = new FakeTransport(clock, { userId });
		const events: StateEvent[] = [];
		transport.onState((event) => events.push(event));
		const created = await transport.createRoom({
			nickname: 'Аня'
		});
		await transport.connect(created.roomId);

		await transport.applyCommand(created.roomId, 0, { type: 'play', position: 0 });

		expect(
			events.some((event) => event.state.version === 1 && event.state.status === 'playing')
		).toBe(true);
	});

	it('delivers duplicate zero-latency events in order', async () => {
		const transport = new FakeTransport(new FakeClock(), { userId });
		const events: StateEvent[] = [];
		transport.onState((event) => events.push(event));
		const created = await transport.createRoom({ nickname: 'Аня' });
		await transport.connect(created.roomId);
		transport.server.faults.duplicateRate = 1;

		await transport.applyCommand(created.roomId, 0, { type: 'pause', position: 0 });

		const versionOneEvents = events.filter((event) => event.state.version === 1);
		expect(versionOneEvents).toHaveLength(2);
		expect(versionOneEvents[0]).toEqual(versionOneEvents[1]);
	});

	it('supports claimHost at zero latency', async () => {
		const serverTransport = new FakeTransport(new FakeClock(), { userId });
		const created = await serverTransport.createRoom({ nickname: 'Аня' });
		await serverTransport.connect(created.roomId);
		// Host present cannot claim; version remains unchanged but no crash occurs.
		const result = await serverTransport.claimHost(created.roomId);
		expect(result.ok).toBe(true);
	});

	it('schedules positive-latency events on FakeClock and disconnect cancels them', async () => {
		const clock = new FakeClock();
		const transport = new FakeTransport(clock, { userId });
		const events: StateEvent[] = [];
		transport.onState((event) => events.push(event));
		const created = await transport.createRoom({ nickname: 'Аня' });
		await transport.connect(created.roomId);
		transport.server.faults.latencyMs = 100;

		await transport.applyCommand(created.roomId, 0, { type: 'play', position: 0 });
		expect(events.filter((event) => event.state.version === 1)).toHaveLength(0);
		clock.advance(100);
		await flush();
		expect(events.some((event) => event.state.version === 1)).toBe(true);

		const count = events.length;
		await transport.applyCommand(created.roomId, 1, { type: 'pause', position: 0 });
		await transport.disconnect();
		clock.advance(1000);
		await flush();
		expect(events.length).toBe(count);
	});
});

const HOST = '00000000-0000-4000-8000-000000000001';
const GUEST = '00000000-0000-4000-8000-000000000002';
const OTHER = '00000000-0000-4000-8000-000000000003';

describe('FakeTransportServer room discovery', () => {
	it('lists active host and member rooms without local state', () => {
		const clock = new FakeClock();
		const server = new FakeTransportServer(clock);
		const hostRoom = server.createRoom(HOST, { nickname: 'Host' });
		const guestRoom = server.createRoom(GUEST, { nickname: 'Guest' });
		guestRoom.members.set(HOST, { nickname: 'Host2', joinedAtMs: 0, lastSeenAtMs: 0 });

		const result = server.listMyRooms(HOST);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.rooms.map((room) => room.roomId).sort()).toEqual(
			[hostRoom.id, guestRoom.id].sort()
		);
		expect(result.rooms.find((room) => room.roomId === hostRoom.id)).toMatchObject({
			joinToken: hostRoom.joinToken,
			hostId: HOST,
			source: null
		});
	});

	it('keeps a left but still-active host room and hides stale or foreign rooms', () => {
		const clock = new FakeClock();
		const server = new FakeTransportServer(clock);
		const room = server.createRoom(HOST, { nickname: 'Host' });
		server.leaveRoom(HOST, room.id);

		const stale = server.createRoom(HOST, { nickname: 'Host' });
		stale.lastActiveAtMs = clock.mono() - 3_600_001;

		server.createRoom(OTHER, { nickname: 'Other' });

		const result = server.listMyRooms(HOST);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.rooms.map((entry) => entry.roomId)).toEqual([room.id]);
	});

	it('peeks an existing room token and rejects a missing token', () => {
		const clock = new FakeClock();
		const server = new FakeTransportServer(clock);
		const room = server.createRoom(HOST, { nickname: 'Host' });

		expect(server.peekRoom(room.joinToken)).toMatchObject({ ok: true, roomId: room.id });
		expect(server.peekRoom('0000')).toMatchObject({ ok: false, code: 'room_not_found' });
	});
});
