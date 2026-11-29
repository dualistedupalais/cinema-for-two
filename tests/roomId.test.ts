import { describe, expect, it } from 'vitest';
import {
  createRoomId,
  createSecret,
  hashSecret,
  parseRoomLink,
  signRoomId,
  timingSafeEqual,
  verifyRoomId,
} from '../src/shared/roomId';

const ROOM_KEY = 'test-room-key-0123456789';
const OTHER_KEY = 'other-room-key-9876543210';
const ROOM_ID_RE = /^[0-9a-f]{32}$/;
const SECRET_RE = /^[A-Za-z0-9_-]{22}$/;

describe('createRoomId', () => {
  it('возвращает 32 hex roomId и 22 символа base64url секрета', async () => {
    const link = await createRoomId(ROOM_KEY);

    expect(link.roomId).toMatch(ROOM_ID_RE);
    expect(link.roomId).toHaveLength(32);
    expect(link.secret).toMatch(SECRET_RE);
    expect(link.secret).toHaveLength(22);
  });

  it('созданный roomId проходит verifyRoomId с тем же ключом', async () => {
    const link = await createRoomId(ROOM_KEY);

    await expect(verifyRoomId(link.roomId, ROOM_KEY)).resolves.toBe(true);
  });

  it('каждый вызов даёт новую пару (коллизия ~2^-64, тест практический)', async () => {
    const links = await Promise.all([
      createRoomId(ROOM_KEY),
      createRoomId(ROOM_KEY),
      createRoomId(ROOM_KEY),
      createRoomId(ROOM_KEY),
    ]);

    expect(new Set(links.map((l) => l.roomId)).size).toBe(4);
    expect(new Set(links.map((l) => l.secret)).size).toBe(4);
  });

  it('секрет из createRoomId имеет форму createSecret (22 base64url, 16 байт)', async () => {
    const { secret } = await createRoomId(ROOM_KEY);

    expect(secret).toHaveLength(22);
    expect(secret).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(decodeBase64Url(secret)).toHaveLength(16);
  });
});

describe('verifyRoomId', () => {
  it('испорченный MAC отклоняется в любой позиции', async () => {
    const { roomId } = await createRoomId(ROOM_KEY);

    for (let i = 16; i < 32; i += 1) {
      const ch = roomId[i] as string;
      const replacement = ch === '0' ? '1' : '0';
      const tampered = roomId.slice(0, i) + replacement + roomId.slice(i + 1);

      expect(tampered).not.toBe(roomId);
      await expect(verifyRoomId(tampered, ROOM_KEY)).resolves.toBe(false);
    }
  });

  it('испорченная случайная часть (MAC не пересчитан) отклоняется', async () => {
    const { roomId } = await createRoomId(ROOM_KEY);
    const ch = roomId[0] as string;
    const tampered = (ch === '0' ? '1' : '0') + roomId.slice(1);

    await expect(verifyRoomId(tampered, ROOM_KEY)).resolves.toBe(false);
  });

  it('чужой ключ отклоняется', async () => {
    const { roomId } = await createRoomId(ROOM_KEY);

    await expect(verifyRoomId(roomId, OTHER_KEY)).resolves.toBe(false);
  });

  it('неверный формат отклоняется', async () => {
    const { roomId } = await createRoomId(ROOM_KEY);
    const invalid = [
      '',
      ' ',
      '0'.repeat(31),
      '0'.repeat(33),
      `${roomId}a`,
      roomId.toUpperCase(),
      roomId.replace(/^./, 'g'),
      `${roomId}\n`,
      ` ${roomId}`,
      `/${roomId}`,
      `/r/${roomId}`,
      `${roomId}.abc`,
      'g'.repeat(32),
      '-'.repeat(32),
    ];

    for (const value of invalid) {
      await expect(verifyRoomId(value, ROOM_KEY)).resolves.toBe(false);
    }
  });
});

describe('signRoomId', () => {
  it('детерминирован для одной пары rndHex + key', async () => {
    const first = await signRoomId('0011223344556677', ROOM_KEY);
    const second = await signRoomId('0011223344556677', ROOM_KEY);

    expect(first).toBe(second);
    expect(first).toMatch(/^[0-9a-f]{16}$/);
  });

  it('совпадает с MAC внутри roomId от createRoomId', async () => {
    const { roomId } = await createRoomId(ROOM_KEY);
    const rndHex = roomId.slice(0, 16);
    const mac = roomId.slice(16);

    await expect(signRoomId(rndHex, ROOM_KEY)).resolves.toBe(mac);
  });

  it('зависит от rndHex и от ключа', async () => {
    const base = await signRoomId('0011223344556677', ROOM_KEY);

    await expect(signRoomId('0011223344556678', ROOM_KEY)).resolves.not.toBe(base);
    await expect(signRoomId('0011223344556677', OTHER_KEY)).resolves.not.toBe(base);
  });

  it('пустой rndHex при валидном ключе даёт 16 hex', async () => {
    await expect(signRoomId('', ROOM_KEY)).resolves.toMatch(/^[0-9a-f]{16}$/);
  });

  it('пустой ключ отклоняется явно', async () => {
    await expect(signRoomId('0011223344556677', '')).rejects.toThrow('ROOM_KEY');
  });
});

describe('parseRoomLink', () => {
  it('разбирает валидный путь /r/<roomId>.<secret>', async () => {
    const link = await createRoomId(ROOM_KEY);

    expect(parseRoomLink(`/r/${link.roomId}.${link.secret}`)).toEqual({
      roomId: link.roomId,
      secret: link.secret,
    });
  });

  it('допускает один завершающий слэш', async () => {
    const link = await createRoomId(ROOM_KEY);

    expect(parseRoomLink(`/r/${link.roomId}.${link.secret}/`)).toEqual({
      roomId: link.roomId,
      secret: link.secret,
    });
  });

  it('roomId из разобранной ссылки проходит verifyRoomId', async () => {
    const link = await createRoomId(ROOM_KEY);
    const parsed = parseRoomLink(`/r/${link.roomId}.${link.secret}`);
    if (!parsed) throw new Error('parseRoomLink вернул null для валидной ссылки');

    await expect(verifyRoomId(parsed.roomId, ROOM_KEY)).resolves.toBe(true);
  });

  it('невалидные пути отклоняются', async () => {
    const { roomId, secret } = await createRoomId(ROOM_KEY);
    const invalid = [
      '',
      '/',
      `/${roomId}.${secret}`,
      `/R/${roomId}.${secret}`,
      `/room/${roomId}.${secret}`,
      `/r/${roomId}`,
      `/r/${secret}`,
      `/r/${roomId}.${secret.slice(0, 21)}`,
      `/r/${roomId}.${secret}A`,
      `/r/${roomId}.${secret}//`,
      `/r/${roomId}.${secret}?a=1`,
      `/r/${roomId}.${secret}#x`,
      `/r/${roomId.toUpperCase()}.${secret}`,
      `/r/${roomId.slice(0, 31)}.${secret}`,
      `/r/${roomId}a.${secret}`,
      `/r/${roomId}.${'!'.repeat(22)}`,
      `/r/${roomId}.${'+'.repeat(22)}`,
      `/r/${roomId}.${'/'.repeat(22)}`,
      `/r/${roomId}.${'='.repeat(22)}`,
      `/r/${roomId}.${secret}extra`,
    ];

    for (const value of invalid) {
      expect(parseRoomLink(value)).toBeNull();
    }
  });
});

describe('hashSecret', () => {
  it('стабилен для одного секрета', async () => {
    const first = await hashSecret('some-secret');
    const second = await hashSecret('some-secret');

    expect(first).toBe(second);
  });

  it('не равен секрету и не содержит его', async () => {
    const secret = 'some-secret';
    const hash = await hashSecret(secret);

    expect(hash).not.toBe(secret);
    expect(hash.includes(secret)).toBe(false);
  });

  it('даёт 43 символа base64url (SHA-256 без padding)', async () => {
    const hash = await hashSecret('some-secret');

    expect(hash).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('разные секреты дают разные хэши, включая пустой и пробел', async () => {
    const values = ['', ' ', 'a', 'A', 'some-secret', 'some-secret ', ' some-secret'];
    const hashes = await Promise.all(values.map((value) => hashSecret(value)));

    expect(new Set(hashes).size).toBe(values.length);
  });

  it('хэш секрета из ссылки совпадает с хэшем исходного секрета', async () => {
    const link = await createRoomId(ROOM_KEY);
    const parsed = parseRoomLink(`/r/${link.roomId}.${link.secret}`);
    if (!parsed) throw new Error('parseRoomLink вернул null для валидной ссылки');

    await expect(hashSecret(parsed.secret)).resolves.toBe(await hashSecret(link.secret));
  });
});

function decodeBase64Url(value: string): Uint8Array {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
  const binary = atob(padded);
  return Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
}

describe('createSecret', () => {
  it('возвращает 22 символа base64url', () => {
    const secret = createSecret();

    expect(secret).toHaveLength(22);
    expect(secret).toMatch(/^[A-Za-z0-9_-]{22}$/);
  });

  it('декодируется в ровно 16 байт', () => {
    const secret = createSecret();
    const bytes = decodeBase64Url(secret);

    expect(bytes).toHaveLength(16);
  });

  it('две последовательные генерации различаются', () => {
    const first = createSecret();
    const second = createSecret();

    expect(first).not.toBe(second);
  });
});

describe('timingSafeEqual', () => {
  it('равные строки → true', () => {
    expect(timingSafeEqual('abc', 'abc')).toBe(true);
    expect(timingSafeEqual('', '')).toBe(true);
    expect(timingSafeEqual('0'.repeat(16), '0'.repeat(16))).toBe(true);
  });

  it('разные строки одной длины → false', () => {
    expect(timingSafeEqual('abc', 'abd')).toBe(false);
    expect(timingSafeEqual('abc', 'Abc')).toBe(false);
    expect(timingSafeEqual('abc', 'cba')).toBe(false);
    expect(timingSafeEqual('0'.repeat(16), '0'.repeat(15) + '1')).toBe(false);
  });

  it('строки разной длины → false, без исключения', () => {
    expect(timingSafeEqual('', 'a')).toBe(false);
    expect(timingSafeEqual('a', '')).toBe(false);
    expect(timingSafeEqual('abc', 'abcd')).toBe(false);
    expect(timingSafeEqual('abcd', 'abc')).toBe(false);
    expect(timingSafeEqual('a'.repeat(100), 'a'.repeat(101))).toBe(false);
  });

  it('префикс не считается равным', () => {
    const value = 'a'.repeat(32);

    expect(timingSafeEqual(value, value.slice(0, 31))).toBe(false);
    expect(timingSafeEqual(value.slice(0, 31), value)).toBe(false);
  });
});
