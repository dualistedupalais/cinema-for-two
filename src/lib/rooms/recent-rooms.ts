import { z } from 'zod';
import { JOIN_TOKEN_PATTERN } from '../protocol/constants';
import { formatRoomCode, normalizeJoinToken } from './entry';

export const RECENT_ROOMS_KEY = 'watchin:recent-rooms';
const MAX_RECENT_ROOMS = 5;

export interface RecentRoom {
	token: string;
	lastSourceTitle?: string;
	updatedAt: number;
}

const tokenSchema = z.string().regex(JOIN_TOKEN_PATTERN);

const storedRecentRoomSchema = z
	.object({
		token: tokenSchema,
		lastSourceTitle: z.string().optional(),
		updatedAt: z.number().finite()
	})
	.loose();

function getStorage(): Storage | null {
	try {
		return typeof localStorage === 'undefined' ? null : localStorage;
	} catch {
		return null;
	}
}

function normalizeTitle(title: string | undefined): string | undefined {
	if (typeof title !== 'string') return undefined;
	const trimmed = title.trim();
	return trimmed ? trimmed.slice(0, 120) : undefined;
}

function normalizeRoom(value: unknown): RecentRoom | null {
	const parsed = storedRecentRoomSchema.safeParse(value);
	if (!parsed.success) return null;
	const token = normalizeJoinToken(parsed.data.token);
	if (token === null) return null;
	const title = normalizeTitle(parsed.data.lastSourceTitle);
	return {
		token,
		...(title ? { lastSourceTitle: title } : {}),
		updatedAt: parsed.data.updatedAt
	};
}

/** Best effort: broken/unavailable storage reads as empty list. Never throws. */
export function readRecentRooms(): RecentRoom[] {
	try {
		const raw = getStorage()?.getItem(RECENT_ROOMS_KEY);
		if (!raw) return [];
		const parsed = z.array(z.unknown()).safeParse(JSON.parse(raw));
		if (!parsed.success) return [];
		const seen = new Set<string>();
		const rooms: RecentRoom[] = [];
		for (const item of parsed.data) {
			const room = normalizeRoom(item);
			if (!room || seen.has(room.token)) continue;
			seen.add(room.token);
			rooms.push(room);
			if (rooms.length >= MAX_RECENT_ROOMS) break;
		}
		return rooms;
	} catch {
		return [];
	}
}

function writeRecentRooms(rooms: RecentRoom[]): void {
	try {
		getStorage()?.setItem(RECENT_ROOMS_KEY, JSON.stringify(rooms.slice(0, MAX_RECENT_ROOMS)));
	} catch {
		// Best effort: persistence loss must not block navigation.
	}
}

/** Moves room to the front and updates metadata. Invalid tokens are ignored. */
export function rememberRecentRoom(entry: {
	token: string;
	lastSourceTitle?: string;
	updatedAt?: number;
}): void {
	const token = normalizeJoinToken(entry.token);
	if (token === null) return;
	const existing = readRecentRooms().find((room) => room.token === token);
	const title = normalizeTitle(entry.lastSourceTitle ?? existing?.lastSourceTitle);
	const next: RecentRoom = {
		token,
		...(title ? { lastSourceTitle: title } : {}),
		updatedAt: entry.updatedAt ?? Date.now()
	};
	writeRecentRooms([next, ...readRecentRooms().filter((room) => room.token !== token)]);
}

export function forgetRecentRoom(token: string): void {
	const normalized = normalizeJoinToken(token);
	if (normalized === null) return;
	writeRecentRooms(readRecentRooms().filter((room) => room.token !== normalized));
}

export function formatRecentRoomCode(token: string): string {
	return formatRoomCode(token);
}
