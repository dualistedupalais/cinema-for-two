import { describe, expect, it } from 'vitest';
import { parseVkUrl, parseYouTubeUrl, toVideoSource } from './parse-url';

describe('parseYouTubeUrl', () => {
	it.each([
		['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
		['https://youtube.com/watch?v=dQw4w9WgXcQ&t=30&list=PL123', 'dQw4w9WgXcQ'],
		['http://youtube.com/watch?v=dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
		['https://m.youtube.com/watch?v=dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
		['https://music.youtube.com/watch?v=dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
		['https://youtu.be/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
		['https://youtu.be/dQw4w9WgXcQ?t=42', 'dQw4w9WgXcQ'],
		['https://www.youtube.com/embed/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
		['https://www.youtube.com/shorts/dQw4w9WgXcQ?feature=share', 'dQw4w9WgXcQ'],
		['https://www.youtube.com/live/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
		['https://www.youtube.com/watch?v=dQw4w9WgXcQ&v=aaaaaaaaaaa', 'dQw4w9WgXcQ'],
		['https://www.youtube.com/watch/?v=dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
		['dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
		['  https://youtu.be/dQw4w9WgXcQ  ', 'dQw4w9WgXcQ']
	])('accepts %s', (input, videoId) => {
		expect(parseYouTubeUrl(input)).toEqual({ ok: true, value: { videoId } });
	});

	it.each([
		['', 'empty'],
		['   ', 'empty'],
		['javascript:alert(1)', 'unsupported_url'],
		['ftp://youtube.com/watch?v=dQw4w9WgXcQ', 'unsupported_url'],
		['not a url', 'unsupported_url'],
		['https://youtube.com:8443/watch?v=dQw4w9WgXcQ', 'unsupported_url'],
		['https://user@youtube.com/watch?v=dQw4w9WgXcQ', 'unsupported_url'],
		['https://youtube.com.evil.test/watch?v=dQw4w9WgXcQ', 'unsupported_host'],
		['https://evil.test/youtube.com/watch?v=dQw4w9WgXcQ', 'unsupported_host'],
		['https://yоutube.com/watch?v=dQw4w9WgXcQ', 'unsupported_host'],
		['https://youtube.com/watch?v=short', 'invalid_id'],
		['https://youtube.com/watch?v=dQw4w9WgXcQextra', 'invalid_id'],
		['https://youtube.com/watch?v=dQw4w9WgXc!', 'invalid_id'],
		['https://youtube.com/watch', 'invalid_id'],
		['https://youtube.com/watch?v=', 'invalid_id'],
		['https://youtu.be/', 'invalid_id'],
		['https://youtube.com/embed/dQw4w9WgXcQ/extra', 'invalid_id'],
		['https://youtube.com/channel/dQw4w9WgXcQ', 'invalid_id'],
		['https://www.youtube.com/embed/videoseries?list=PL123', 'unsupported_url'],
		['https://www.youtube.com/embed/live_stream?channel=UC123', 'unsupported_url'],
		['videoseries', 'unsupported_url'],
		['live_stream', 'unsupported_url'],
		[`https://youtube.com/watch?v=${'a'.repeat(2100)}`, 'too_long']
	])('rejects %s with %s', (input, code) => {
		expect(parseYouTubeUrl(input)).toEqual({ ok: false, code });
	});
});

describe('parseVkUrl', () => {
	it.each([
		['https://vk.com/video-22822305_456241864', { ownerId: '-22822305', videoId: '456241864' }],
		[
			'https://vk.ru/video-22822305_456241864_hash123',
			{ ownerId: '-22822305', videoId: '456241864', hash: 'hash123' }
		],
		['https://vkvideo.ru/video123_456', { ownerId: '123', videoId: '456' }],
		['https://m.vk.ru/video-1_2/', { ownerId: '-1', videoId: '2' }],
		['http://vk.com/video1_2', { ownerId: '1', videoId: '2' }],
		['https://vk.com/wall-1_2?z=video-1_2', { ownerId: '-1', videoId: '2' }],
		[
			'https://vk.com/feed?z=video-22822305_456241864_abcDEF12',
			{ ownerId: '-22822305', videoId: '456241864', hash: 'abcDEF12' }
		],
		[
			'https://vk.com/video_ext.php?oid=-22822305&id=456241864&hash=abc123',
			{ ownerId: '-22822305', videoId: '456241864', hash: 'abc123' }
		],
		['https://vk.com/video_ext.php?oid=-1&id=2', { ownerId: '-1', videoId: '2' }],
		['https://vk.com/video-1_2?hash=abc123', { ownerId: '-1', videoId: '2', hash: 'abc123' }],
		['https://vk.com/video-1_2?js_api=1&t=10s', { ownerId: '-1', videoId: '2' }]
	])('accepts %s', (input, expected) => {
		expect(parseVkUrl(input)).toEqual({ ok: true, value: expected });
	});

	it.each([
		['', 'empty'],
		['   ', 'empty'],
		['javascript:alert(1)', 'unsupported_url'],
		['ftp://vk.com/video-1_2', 'unsupported_url'],
		['https://user@vk.com/video-1_2', 'unsupported_url'],
		['https://vk.com:8443/video-1_2', 'unsupported_url'],
		['https://vk.com.evil.test/video-1_2', 'unsupported_host'],
		['https://youtube.com/video-1_2', 'unsupported_host'],
		['https://vk.соm/video-1_2', 'unsupported_host'],
		['https://vk.com/video-abc_2', 'invalid_id'],
		['https://vk.com/video-1_', 'invalid_id'],
		['https://vk.com/video-1_2_short', 'invalid_id'],
		['https://vk.com/video-1_2?hash=bad!', 'invalid_id'],
		['https://vk.com/video_ext.php?oid=-1&id=', 'invalid_id'],
		['https://vk.com/wall-1_2', 'invalid_id'],
		[`https://vk.com/video-1_2?z=${'a'.repeat(2100)}`, 'too_long']
	])('rejects %s with %s', (input, code) => {
		expect(parseVkUrl(input)).toEqual({ ok: false, code });
	});
});

describe('toVideoSource', () => {
	it.each([
		['youtube', 'https://youtu.be/dQw4w9WgXcQ', { type: 'youtube', videoId: 'dQw4w9WgXcQ' }],
		[
			'vk',
			'https://vk.com/video-22822305_456241864_abcDEF12',
			{ type: 'vk', ownerId: '-22822305', videoId: '456241864', hash: 'abcDEF12' }
		],
		['vk', 'https://vk.com/video-1_2', { type: 'vk', ownerId: '-1', videoId: '2' }]
	] as const)('maps a valid %s link', (kind, input, expected) => {
		expect(toVideoSource(kind, input)).toEqual(expected);
	});

	it.each([
		['youtube', 'https://youtube.com/watch?v=short'],
		['youtube', 'not a url'],
		['vk', 'https://vk.com/wall-1_2'],
		['vk', 'not a url']
	] as const)('returns null for an invalid %s link', (kind, input) => {
		expect(toVideoSource(kind, input)).toBeNull();
	});
});
