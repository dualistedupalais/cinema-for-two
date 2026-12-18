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

	it('local mp4 on iOS with webkit fullscreen detects native capability (IOS-1: wiring deferred to IOS-2)', () => {
		const video = { webkitEnterFullscreen: () => {} } as unknown as HTMLVideoElement;
		const caps = getPlatformCapabilities('local_mp4', video, { ua: 'iPhone' });
		expect(caps.canNativeFullscreen).toBe(true);
		// IOS-1 keeps existing CSS stage fullscreen for local video; IOS-2 switches to native on iOS.
		expect(caps.fullscreenMode).toBe('css');
	});

	it('youtube on iOS has no fullscreen/pip and reason', () => {
		expect(getPlatformCapabilities('youtube', null, { ua: 'iPhone' })).toEqual({
			canNativeFullscreen: false,
			canPip: false,
			fullscreenMode: 'none',
			pipMode: 'none',
			reason: 'youtube-embed'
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
