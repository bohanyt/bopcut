// Requests sent while the page closes (`keepalive`) outlive it, but browsers allow such requests
// 64 KiB of body in all at a time. This leaves room for a small one beside.
export const KEEPALIVE_MAX_BYTES = 60 * 1024;

/** Whether `body` is small enough for a request that outlives the page. */
export function fitsKeepalive(body: string): boolean {
	return new TextEncoder().encode(body).byteLength <= KEEPALIVE_MAX_BYTES;
}
