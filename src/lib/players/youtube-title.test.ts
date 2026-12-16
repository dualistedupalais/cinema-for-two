import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchYouTubeTitle } from './youtube-title';

/** Cache keys are video ids; each test uses its own so the module cache stays neutral. */
function stubFetch(result: Response | Error): ReturnType<typeof vi.fn> {
	const fetchMock = vi.fn(() =>
		result instanceof Error ? Promise.reject(result) : Promise.resolve(result)
	);
	vi.stubGlobal('fetch', fetchMock);
	return fetchMock;
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('fetchYouTubeTitle', () => {
	it('resolves the oEmbed title and asks YouTube once per video id', async () => {
		const fetchMock = stubFetch(
			new Response(JSON.stringify({ title: 'Big Buck Bunny' }), { status: 200 })
		);

		await expect(fetchYouTubeTitle('aaaaaaaaaaa')).resolves.toBe('Big Buck Bunny');
		await expect(fetchYouTubeTitle('aaaaaaaaaaa')).resolves.toBe('Big Buck Bunny');
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it('returns null on a network error and on a non-ok response', async () => {
		stubFetch(new Error('offline'));
		await expect(fetchYouTubeTitle('bbbbbbbbbbb')).resolves.toBeNull();

		stubFetch(new Response('nope', { status: 404 }));
		await expect(fetchYouTubeTitle('ccccccccccc')).resolves.toBeNull();
	});
});
