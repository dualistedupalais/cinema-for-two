import { describe, expect, it } from 'vitest';
import { getPlatformCapabilities, isIOSLikeDevice } from './capabilities';

describe('getPlatformCapabilities', () => {
	it('detects iOS UA', () => {
		expect(isIOSLikeDevice({ ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)' })).toBe(
			true
		);
		expect(isIOSLikeDevice({ ua: 'Mozilla/5.0 (X11; Linux x86_64)' })).toBe(false);
	});

	it('detects iPadOS desktop UA', () => {
		expect(
			isIOSLikeDevice({
				ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15)',
				platform: 'MacIntel',
				maxTouchPoints: 5
			})
		).toBe(true);
	});

	it('local mp4 without video element has no capabilities', () => {
		expect(getPlatformCapabilities('local_mp4', null, { ua: 'iPhone' })).toEqual({
			canNativeFullscreen: false,
			canPip: false,
			fullscreenMode: 'none',
			pipMode: 'none',
			reason: 'no-video-element'
		});
	});

	it('local mp4 on iOS with webkit fullscreen uses native fullscreen mode', () => {
		const video = { webkitEnterFullscreen: () => {} } as unknown as HTMLVideoElement;
		const caps = getPlatformCapabilities('local_mp4', video, { ua: 'iPhone' });
		expect(caps.canNativeFullscreen).toBe(true);
		expect(caps.fullscreenMode).toBe('native');
	});

	it('local mp4 on iOS with standard PiP reports native PiP', () => {
		const video = {
			webkitEnterFullscreen: () => {},
			requestPictureInPicture: () => Promise.resolve()
		} as unknown as HTMLVideoElement;
		const caps = getPlatformCapabilities('local_mp4', video, {
			ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)',
			pictureInPictureEnabled: true
		});
		expect(caps).toMatchObject({
			canNativeFullscreen: true,
			canPip: true,
			fullscreenMode: 'native',
			pipMode: 'native'
		});
	});

	it('local mp4 on iOS without native fullscreen API is not exposed as fullscreen-capable', () => {
		const video = {} as unknown as HTMLVideoElement;
		const caps = getPlatformCapabilities('local_mp4', video, { ua: 'iPhone' });
		expect(caps).toEqual({
			canNativeFullscreen: false,
			canPip: false,
			fullscreenMode: 'none',
			pipMode: 'none'
		});
	});

	it('local mp4 on desktop keeps css fullscreen and detects standard PiP', () => {
		const video = {
			requestPictureInPicture: () => Promise.resolve()
		} as unknown as HTMLVideoElement;
		const caps = getPlatformCapabilities('local_mp4', video, {
			ua: 'Mozilla/5.0 (X11; Linux x86_64)',
			pictureInPictureEnabled: true
		});
		expect(caps).toEqual({
			canNativeFullscreen: false,
			canPip: true,
			fullscreenMode: 'css',
			pipMode: 'native'
		});
	});

	it('youtube on iOS uses css fullscreen but no native fullscreen/pip', () => {
		expect(getPlatformCapabilities('youtube', null, { ua: 'iPhone' })).toEqual({
			canNativeFullscreen: false,
			canPip: false,
			fullscreenMode: 'css',
			pipMode: 'none',
			reason: 'youtube-embed'
		});
	});

	it('vk on iOS uses css fullscreen but no native fullscreen/pip', () => {
		expect(getPlatformCapabilities('vk', null, { ua: 'iPhone' })).toEqual({
			canNativeFullscreen: false,
			canPip: false,
			fullscreenMode: 'css',
			pipMode: 'none',
			reason: 'vk-embed'
		});
	});

	it('vk on desktop keeps css fullscreen', () => {
		expect(getPlatformCapabilities('vk', null, { ua: 'X11 Linux' })).toEqual({
			canNativeFullscreen: false,
			canPip: false,
			fullscreenMode: 'css',
			pipMode: 'none',
			reason: 'vk-embed'
		});
	});
});
