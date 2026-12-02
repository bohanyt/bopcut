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
