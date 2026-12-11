// Requests sent while the page closes (`keepalive`) outlive it, but browsers allow such requests
// 64 KiB of body in all at a time. One body is at most this, which leaves room for a small one beside.
export const KEEPALIVE_MAX_BYTES = 60 * 1024;
/** What the claimed requests may use together; the rest is kept for small ones that do not claim. */
const KEEPALIVE_SHARED_BYTES = 63 * 1024;

/** Bytes of the requests that outlive the page still in flight, from claimKeepalive. */
let claimedBytes = 0;

/**
 * Claims room for `body` in a request that outlives the page, beside those still in flight: a release
 * to call once it is answered, or null when it does not fit (the browser would refuse the request; send
 * it as an ordinary one).
 */
export function claimKeepalive(body: string): (() => void) | null {
	const bytes = new TextEncoder().encode(body).byteLength;
	if (bytes > KEEPALIVE_MAX_BYTES || claimedBytes + bytes > KEEPALIVE_SHARED_BYTES) return null;
	claimedBytes += bytes;
	let released = false;
	return () => {
		if (released) return;
		released = true;
		claimedBytes -= bytes;
	};
}
