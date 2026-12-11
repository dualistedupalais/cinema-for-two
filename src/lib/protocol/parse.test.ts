import { describe, expect, it } from 'vitest';
import { parseChatEvent, parsePresenceMeta, parseRoomCommand, parseStateEvent } from './parse';

const validState = {
	version: 1,
	hostId: '00000000-0000-4000-8000-000000000001',
	source: null,
	status: 'paused',
	anchorPosition: 0,
	anchorAtMs: 1_700_000_000_000,
	rate: 1,
	updatedAtMs: 1_700_000_000_000
};

describe('parseStateEvent', () => {
	it('returns the validated event', () => {
		const parsed = parseStateEvent({ v: 1, state: validState });
		expect(parsed).toEqual({ ok: true, value: { v: 1, state: validState } });
	});

	it('rejects an unknown major version without throwing', () => {
		expect(parseStateEvent({ v: 2, state: validState })).toEqual({
			ok: false,
			code: 'unknown_version'
		});
	});

	it('rejects non-objects, missing versions and malformed states', () => {
		for (const input of [null, undefined, 'state', 42, [], {}, { v: '1', state: validState }]) {
			expect(parseStateEvent(input)).toEqual({ ok: false, code: 'invalid_payload' });
		}
		expect(parseStateEvent({ v: 1, state: { ...validState, status: 'seeking' } })).toEqual({
			ok: false,
			code: 'invalid_payload'
		});
	});

	it('rejects extra keys smuggled next to the state', () => {
		expect(
			parseStateEvent(JSON.parse(JSON.stringify({ v: 1, state: validState, extra: true })))
		).toEqual({ ok: false, code: 'invalid_payload' });
		expect(
			parseStateEvent({ v: 1, state: { ...validState, __proto__: { polluted: true } } })
		).toEqual({ ok: false, code: 'invalid_payload' });
	});
});

describe('parsePresenceMeta and parseChatEvent', () => {
	it('validates presence and chat payloads', () => {
		expect(
			parsePresenceMeta({
				v: 1,
				nickname: 'Аня',
				joinedAtMs: 1,
				fileStatus: 'none',
				playerStatus: 'paused'
			}).ok
		).toBe(true);
		expect(
			parseChatEvent({
				v: 1,
				id: '00000000-0000-4000-8000-000000000003',
				nickname: 'Аня',
				text: 'привет',
				ts: 1
			}).ok
		).toBe(true);
	});

	it('drops future versions and invalid payloads', () => {
		expect(
			parsePresenceMeta({
				v: 7,
				nickname: 'Аня',
				joinedAtMs: 1,
				fileStatus: 'none',
				playerStatus: 'paused'
			})
		).toEqual({ ok: false, code: 'unknown_version' });
		expect(
			parseChatEvent({
				v: 2,
				id: '00000000-0000-4000-8000-000000000003',
				nickname: 'Аня',
				text: 'привет',
				ts: 1
			})
		).toEqual({ ok: false, code: 'unknown_version' });
		expect(parseChatEvent({ v: 1, text: 'no id' })).toEqual({
			ok: false,
			code: 'invalid_payload'
		});
	});
});

describe('parseRoomCommand', () => {
	it('accepts known commands and flags unknown types separately', () => {
		expect(parseRoomCommand({ type: 'seek', position: 12 })).toEqual({
			ok: true,
			value: { type: 'seek', position: 12 }
		});
		expect(parseRoomCommand({ type: 'rewind', position: 12 })).toEqual({
			ok: false,
			code: 'unknown_type'
		});
		expect(parseRoomCommand({ position: 12 })).toEqual({ ok: false, code: 'invalid_payload' });
		expect(parseRoomCommand(null)).toEqual({ ok: false, code: 'invalid_payload' });
	});

	it('rejects invalid command payloads and extra keys', () => {
		expect(parseRoomCommand({ type: 'seek', position: 43_201 })).toEqual({
			ok: false,
			code: 'invalid_payload'
		});
		expect(parseRoomCommand({ type: 'pause', position: 1, hijack: true })).toEqual({
			ok: false,
			code: 'invalid_payload'
		});
	});
});
