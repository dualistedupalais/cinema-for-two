import { afterEach, describe, expect, it, vi } from 'vitest';
import { browserPip } from '../src/platform/pip';

type Variant = 'webkit' | 'standard' | 'none' | 'webkit-throw' | 'standard-throw';

function makeVideo(variant: Variant) {
  const webkit = vi.fn<(mode: string) => void>();
  const standard = vi.fn<() => Promise<unknown>>(async () => undefined);

  if (variant === 'webkit') webkit.mockImplementation(() => undefined);
  if (variant === 'webkit-throw') webkit.mockImplementation(() => { throw new Error('denied'); });
  if (variant === 'standard-throw') standard.mockImplementation(async () => { throw new Error('denied'); });

  const raw = variant === 'none'
    ? {}
    : variant === 'standard' || variant === 'standard-throw'
      ? { requestPictureInPicture: standard }
      : { webkitSetPresentationMode: webkit, requestPictureInPicture: standard };

  return { video: raw as unknown as HTMLVideoElement, webkit, standard };
}

describe('browserPip().enter (§12.7)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it(' iOS-путь: webkitSetPresentationMode("picture-in-picture"), результат true', async () => {
    const { video, webkit, standard } = makeVideo('webkit');

    await expect(browserPip().enter(video)).resolves.toBe(true);

    expect(webkit).toHaveBeenCalledTimes(1);
    expect(webkit).toHaveBeenCalledWith('picture-in-picture');
    expect(standard).not.toHaveBeenCalled();
  });

  it('Android/ПК-путь: requestPictureInPicture(), результат true', async () => {
    const { video, webkit, standard } = makeVideo('standard');

    await expect(browserPip().enter(video)).resolves.toBe(true);

    expect(standard).toHaveBeenCalledTimes(1);
    expect(webkit).not.toHaveBeenCalled();
  });

  it('нет обоих API: результат false без выброса', async () => {
    const { video } = makeVideo('none');

    await expect(browserPip().enter(video)).resolves.toBe(false);
  });

  it('webkitSetPresentationMode бросил: результат false без выброса', async () => {
    const { video, standard } = makeVideo('webkit-throw');

    await expect(browserPip().enter(video)).resolves.toBe(false);
    expect(standard).not.toHaveBeenCalled();
  });

  it('requestPictureInPicture отклонил: результат false без выброса', async () => {
    const { video, standard } = makeVideo('standard-throw');

    await expect(browserPip().enter(video)).resolves.toBe(false);
    expect(standard).toHaveBeenCalledTimes(1);
  });
});

describe('browserPip().supported (§12.7)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('document отсутствует: supported=false', () => {
    vi.stubGlobal('document', undefined);
    expect(browserPip().supported).toBe(false);
  });

  it('document без pictureInPictureEnabled: supported=false', () => {
    vi.stubGlobal('document', {});
    expect(browserPip().supported).toBe(false);
  });

  it('pictureInPictureEnabled в document: supported=true (даже false)', () => {
    vi.stubGlobal('document', { pictureInPictureEnabled: false });
    expect(browserPip().supported).toBe(true);
  });
});
