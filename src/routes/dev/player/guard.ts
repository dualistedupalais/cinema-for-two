export interface DevPlayerEnvironment {
	dev: boolean;
	e2e: string | undefined;
}

/**
 * The adapter inspection page is a development/test tool. Keeping the decision in
 * a pure function makes both branches testable without building two site variants.
 */
export function isDevPlayerAvailable(environment: DevPlayerEnvironment): boolean {
	return environment.dev || environment.e2e === '1';
}
