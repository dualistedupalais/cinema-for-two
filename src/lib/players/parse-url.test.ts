import { describe, expect, it } from 'vitest';
import { parseYouTubeUrl } from './parse-url';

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
		[`https://youtube.com/watch?v=${'a'.repeat(2100)}`, 'too_long']
	])('rejects %s with %s', (input, code) => {
		expect(parseYouTubeUrl(input)).toEqual({ ok: false, code });
	});
});
