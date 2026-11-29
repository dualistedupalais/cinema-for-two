import { describe, expect, it, vi } from 'vitest';
import { createDeviceId } from '../src/client/app/deviceId';

describe('createDeviceId', () => {
  it('uses randomUUID when the browser provides it', () => {
    const getRandomValues = vi.fn((bytes: Uint8Array<ArrayBuffer>) => bytes);

    expect(createDeviceId({ randomUUID: () => 'browser-uuid', getRandomValues })).toBe(
      'browser-uuid',
    );
    expect(getRandomValues).not.toHaveBeenCalled();
  });

  it('builds a v4 UUID with getRandomValues when randomUUID is unavailable', () => {
    const getRandomValues = vi.fn((bytes: Uint8Array<ArrayBuffer>) => {
      bytes.set(Array.from({ length: 16 }, (_, index) => index));
      return bytes;
    });

    expect(createDeviceId({ getRandomValues })).toBe('00010203-0405-4607-8809-0a0b0c0d0e0f');
    expect(getRandomValues).toHaveBeenCalledOnce();
  });
});
