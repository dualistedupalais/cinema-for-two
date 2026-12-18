/**
 * Anonymous sign-in is rate limited per IP, and a shared NAT (or a test run that
 * opens several contexts) can hit the limit legitimately. Retry with an escalating
 * delay instead of failing the entry immediately.
 */
export const AUTH_RETRY_DELAYS_MS = [1000, 2000, 4000] as const;

/** On a dead network the SDK's anonymous sign-in can stay pending forever. */
export const AUTH_SIGN_IN_TIMEOUT_MS = 15_000;
