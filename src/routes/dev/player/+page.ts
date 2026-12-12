import { error } from '@sveltejs/kit';
import type { PageLoad } from './$types';

export const load: PageLoad = () => {
	// The adapter inspection page is a development/test tool; the static SPA
	// fallback would otherwise expose it in production.
	if (!import.meta.env.DEV && import.meta.env.PUBLIC_E2E !== '1') {
		error(404, 'Not found');
	}
	return {};
};
