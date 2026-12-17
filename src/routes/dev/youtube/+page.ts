import { error } from '@sveltejs/kit';
import type { PageLoad } from './$types';
import { isDevPlayerAvailable } from '../player/guard';

export const load: PageLoad = () => {
	// The static SPA fallback would otherwise expose this tool in production.
	if (
		!isDevPlayerAvailable({
			dev: import.meta.env.DEV,
			e2e: import.meta.env.PUBLIC_E2E as string | undefined
		})
	) {
		error(404, 'Not found');
	}
	return {};
};
