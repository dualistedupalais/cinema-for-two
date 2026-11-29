const ROOM_ID_HEX = 32;
const RANDOM_HEX = 16;
const SECRET_LENGTH = 22;
const encoder = new TextEncoder();

export interface RoomLink {
  roomId: string;
  secret: string;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function toBase64Url(bytes: Uint8Array): string {
  const binary = String.fromCharCode(...bytes);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function randomBytes(length: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(length));
}

export async function signRoomId(rndHex: string, roomKey: string): Promise<string> {
  if (roomKey.length === 0) throw new Error('ROOM_KEY must not be empty');
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(roomKey),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(rndHex));
  return toHex(new Uint8Array(signature).slice(0, 8));
}

/** 128-bit secret for a room link (§2.1). */
export function createSecret(): string {
  return toBase64Url(randomBytes(16));
}

export async function createRoomId(roomKey: string): Promise<RoomLink> {
  const rndHex = toHex(randomBytes(8));
  const mac = await signRoomId(rndHex, roomKey);
  return { roomId: rndHex + mac, secret: createSecret() };
}

export async function verifyRoomId(roomId: string, roomKey: string): Promise<boolean> {
  if (!new RegExp(`^[0-9a-f]{${ROOM_ID_HEX}}$`).test(roomId)) return false;
  const rndHex = roomId.slice(0, RANDOM_HEX);
  const mac = roomId.slice(RANDOM_HEX);
  const expected = await signRoomId(rndHex, roomKey);
  return timingSafeEqual(mac, expected);
}

export function parseRoomLink(path: string): RoomLink | null {
  const match = new RegExp(
    `^/r/([0-9a-f]{${ROOM_ID_HEX}})\\.([A-Za-z0-9_-]{${SECRET_LENGTH}})/?$`,
  ).exec(path);
  if (!match) return null;
  return { roomId: match[1] as string, secret: match[2] as string };
}

export async function hashSecret(secret: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(secret));
  return toBase64Url(new Uint8Array(digest));
}

export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
