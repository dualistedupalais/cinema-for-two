import { describe, expect, it } from 'vitest';
import type { StateEvent } from '../protocol/schemas';
import { FakeClock } from './fake-clock';
import { FakeTransport } from './fake-transport';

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
			title: 'Фильм',
			nickname: 'Аня',
			maxParticipants: 2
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
		const created = await transport.createRoom({ title: 'Фильм', nickname: 'Аня' });
		await transport.connect(created.roomId);
		transport.server.faults.duplicateRate = 1;

		await transport.applyCommand(created.roomId, 0, { type: 'pause', position: 0 });

		const versionOneEvents = events.filter((event) => event.state.version === 1);
		expect(versionOneEvents).toHaveLength(2);
		expect(versionOneEvents[0]).toEqual(versionOneEvents[1]);
	});

	it('supports claimHost at zero latency', async () => {
		const serverTransport = new FakeTransport(new FakeClock(), { userId });
		const created = await serverTransport.createRoom({ title: 'Фильм', nickname: 'Аня' });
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
		const created = await transport.createRoom({ title: 'Фильм', nickname: 'Аня' });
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
