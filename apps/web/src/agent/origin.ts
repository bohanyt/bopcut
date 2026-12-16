/**
 * True when a browser request comes from another origin than the editor's own (same host and port).
 * Clients without an `Origin` header, such as CLIs, are not browsers and are allowed.
 */
export function isForeignOrigin(req: Request): boolean {
	const origin = req.headers.get("origin");
	if (!origin) return false;
	const host = req.headers.get("host");
	const own = host ? `${new URL(req.url).protocol}//${host}` : new URL(req.url).origin;
	return origin !== own;
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Whether the request is addressed by this machine's own name: its browser runs on the computer the server runs on. */
export function isOnThisMachine(req: Request): boolean {
	return LOOPBACK.has(hostName(req.headers.get("host") ?? new URL(req.url).host) ?? "");
}

/** The host names besides this machine's own the server answers to (comma-separated). */
export function allowedHosts(value: string | undefined): string[] {
	return (value ?? "").split(",").flatMap((entry) => hostName(entry) ?? []);
}

/** The name in a Host header, without its port, lowercased (an IPv6 address keeps its brackets). */
function hostName(host: string): string | null {
	const match = /^(\[[0-9a-f:.]+\]|[^:[\]]+)(?::\d{1,5})?$/i.exec(host.trim());
	return match ? match[1].toLowerCase().replace(/\.$/, "") : null;
}

/**
 * Why the server refuses a request, or null. It answers only when it is addressed by this machine's
 * own name (localhost, 127.0.0.1, [::1]) or one in `extraHosts`: a page whose name was pointed at
 * this machine (DNS rebinding) is refused. Under /api it also refuses requests another site's page
 * makes (the browser's Sec-Fetch-Site), so a page elsewhere cannot trigger its actions.
 */
export function refusedRequest({ host, fetchSite, path, extraHosts = [] }: {
	host: string | null;
	fetchSite: string | null;
	path: string;
	extraHosts?: readonly string[];
}): string | null {
	const name = host ? hostName(host) : null;
	if (!name || !(LOOPBACK.has(name) || extraHosts.includes(name))) return "This server only answers to requests addressed to this machine (localhost).";
	if ((path === "/api" || path.startsWith("/api/")) && fetchSite === "cross-site") return "Requests from other sites are refused.";
	return null;
}

/**
 * The 403 for a request `refusedRequest` refuses, or null. The proxy answers it before any page or route;
 * the routes it leaves out (see proxy.ts) call this first themselves.
 */
export function refusedResponse(
	request: Request,
	extraHosts: readonly string[] = allowedHosts(process.env.BOPENCUT_ALLOWED_HOSTS),
): Response | null {
	const reason = refusedRequest({
		// Without a Host header (HTTP/1.0, or a Request made in code) the request is addressed by its URL.
		// Browsers always send one, so a page whose name was pointed here cannot leave it out.
		host: request.headers.get("host") ?? new URL(request.url).host,
		fetchSite: request.headers.get("sec-fetch-site"),
		path: new URL(request.url).pathname,
		extraHosts,
	});
	return reason ? new Response(reason, { status: 403, headers: { "Content-Type": "text/plain; charset=utf-8" } }) : null;
}

const FRAME_ORIGIN = /^https?:\/\/(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(:\d{1,5})?$/i;

/**
 * Headers that keep bopcut's pages out of other sites' frames, so a page elsewhere cannot lay the
 * editor under its own buttons and trick a click (clickjacking). Its own pages may still frame it, and
 * `extra` (BOPENCUT_FRAME_ANCESTORS: origins such as `https://studio.lan:8443`, comma- or
 * space-separated) adds origins on purpose. Anything that is not a plain origin is ignored.
 */
export function frameHeaders(extra: string | undefined): Record<string, string> {
	const origins = (extra ?? "").split(/[\s,]+/).filter((entry) => FRAME_ORIGIN.test(entry));
	return {
		"Content-Security-Policy": ["frame-ancestors 'self'", ...origins].join(" "),
		// For browsers without frame-ancestors; it cannot name other origins, so only without extras.
		...(origins.length === 0 && { "X-Frame-Options": "SAMEORIGIN" }),
	};
}
