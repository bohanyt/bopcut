// Network policy for links the local server fetches on the user's or agent's behalf: links must resolve to
// public addresses, so a link (or a page that tricks the editor) cannot reach the machine or its local
// network. BOPENCUT_ALLOW_PRIVATE_URLS=1 lifts this for people who fetch from their own LAN.
import { lookup } from "node:dns/promises";
import { lookup as lookupCallback, type LookupAddress } from "node:dns";
import http from "node:http";
import https from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { isHttpUrl } from "./time";
import { RetrievalError } from "./server-errors";
import { Cancelled, checkCancelled } from "./jobs";

function ipv4Private(ip: string): boolean {
	const [a, b] = ip.split(".").map(Number);
	return (
		a === 0 || a === 10 || a === 127 ||
		(a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
		(a === 169 && b === 254) ||
		(a === 172 && b >= 16 && b <= 31) ||
		(a === 192 && b === 168) ||
		(a === 198 && (b === 18 || b === 19)) ||
		a >= 224
	);
}

/** The eight 16-bit groups of a valid IPv6 address, whatever its spelling (`::`, a dotted IPv4 tail). */
function ipv6Groups(ip: string): number[] {
	let text = ip.toLowerCase().replace(/%.*$/, "");
	const dotted = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text);
	if (dotted) {
		const [a, b, c, d] = dotted.slice(1).map(Number);
		text = text.slice(0, dotted.index) + `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
	}
	const [head, tail] = text.split("::");
	const groups = (part: string | undefined) => (part ? part.split(":") : []);
	const gap = tail === undefined ? 0 : 8 - groups(head).length - groups(tail).length;
	return [...groups(head), ...Array<string>(gap).fill("0"), ...groups(tail)].map((group) => Number.parseInt(group, 16));
}

/** By the address's value, not its spelling: an IPv4 address inside an IPv6 one counts as that IPv4 address. */
function ipv6Private(ip: string): boolean {
	const g = ipv6Groups(ip);
	if (g.length !== 8 || g.some((group) => !(group >= 0 && group <= 0xffff))) return true;
	const zeroBefore = (end: number) => g.slice(0, end).every((group) => group === 0);
	// The IPv4 address held in groups `at` and `at + 1`.
	const ipv4At = (at: number) => ipv4Private(`${g[at] >> 8}.${g[at] & 255}.${g[at + 1] >> 8}.${g[at + 1] & 255}`);
	if (zeroBefore(6)) return true; // ::, ::1 and IPv4-compatible ::a.b.c.d
	if (zeroBefore(5) && g[5] === 0xffff) return ipv4At(6); // IPv4-mapped ::ffff:0:0/96
	if (zeroBefore(4) && g[4] === 0xffff && g[5] === 0) return ipv4At(6); // IPv4-translated ::ffff:0:0:0/96
	if (g[0] === 0x64 && g[1] === 0xff9b) return g[2] !== 0 || ipv4At(6); // NAT64 64:ff9b::/96, local 64:ff9b:1::/48
	if (g[0] === 0x2002) return ipv4At(1); // 6to4 2002::/16
	if (g[0] === 0x2001 && g[1] === 0x0db8) return true; // documentation 2001:db8::/32
	// Public unicast is 2000::/3. The rest is local (fc00::/7, fe80::/10), multicast or reserved.
	return (g[0] & 0xe000) !== 0x2000;
}

/** True for loopback, private, link-local, CGNAT, multicast and unspecified addresses. */
export function isPrivateAddress(ip: string): boolean {
	const kind = isIP(ip);
	if (kind === 4) return ipv4Private(ip);
	if (kind === 6) return ipv6Private(ip);
	return true;
}

type Resolve = typeof lookup;
type Addresses = { address: string }[];
/**
 * OS host lookups run on Node's small worker pool, which file reads share, and a cancelled request cannot
 * stop its lookup. At most this many run at once; more wait their turn.
 */
const LOOKUP_LIMIT = 2;
type LookupEntry = { promise: Promise<Addresses>; wanted: number };
const lookups = new WeakMap<Resolve, { running: number; waiting: (() => void)[]; hosts: Map<string, LookupEntry> }>();

/**
 * `resolve(host)`, shared by the callers that ask for the same host while it runs. A caller that is
 * cancelled stops waiting at once; a lookup nobody waits for any more is not started.
 */
async function sharedLookup(resolve: Resolve, host: string, signal?: AbortSignal): Promise<Addresses> {
	let state = lookups.get(resolve);
	if (!state) lookups.set(resolve, state = { running: 0, waiting: [], hosts: new Map() });
	const pool = state;
	let entry = pool.hosts.get(host);
	if (!entry) {
		const created: LookupEntry = { wanted: 1, promise: Promise.resolve([]) };
		created.promise = (async () => {
			while (pool.running >= LOOKUP_LIMIT) await new Promise<void>((resolveTurn) => pool.waiting.push(resolveTurn));
			if (created.wanted === 0) {
				// Everyone stopped waiting before its turn: the turn passes on.
				pool.waiting.shift()?.();
				throw new Cancelled("URL lookup");
			}
			pool.running++;
			try {
				return await resolve(host, { all: true });
			} finally {
				pool.running--;
				pool.waiting.shift()?.();
			}
		})().finally(() => {
			if (pool.hosts.get(host) === created) pool.hosts.delete(host);
		});
		created.promise.catch(() => {});
		pool.hosts.set(host, created);
		entry = created;
	} else {
		entry.wanted++;
	}
	const joined = entry;
	let abort: (() => void) | undefined;
	try {
		if (!signal) return await joined.promise;
		const cancelled = new Promise<never>((_, reject) => {
			abort = () => reject(new Cancelled("URL lookup"));
			signal.addEventListener("abort", abort, { once: true });
			if (signal.aborted) abort();
		});
		return await Promise.race([joined.promise, cancelled]);
	} finally {
		joined.wanted--;
		if (abort) signal?.removeEventListener("abort", abort);
	}
}

/** Throws unless every address the link's host resolves to is public (or private links are allowed). */
export async function assertPublicUrl(url: string, env: Record<string, string | undefined> = process.env, resolve = lookup, signal?: AbortSignal): Promise<void> {
	checkCancelled(signal, "URL lookup");
	if (env.BOPENCUT_ALLOW_PRIVATE_URLS === "1") return;
	let host: string;
	try {
		host = new URL(url).hostname.replace(/^\[|\]$/g, "");
	} catch {
		throw new RetrievalError("not a valid link");
	}
	if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) throw new RetrievalError(PRIVATE_LINK);
	const addresses = await (isIP(host) ? Promise.resolve([{ address: host }]) : sharedLookup(resolve, host, signal)).catch((error: unknown) => {
		if (error instanceof Cancelled) throw error;
		throw new RetrievalError("the link's host could not be resolved: " + host);
	});
	if (addresses.some((a) => isPrivateAddress(a.address))) throw new RetrievalError(PRIVATE_LINK);
}

export const PRIVATE_LINK = "links to this machine or the local network are not fetched (set BOPENCUT_ALLOW_PRIVATE_URLS=1 to allow)";

/**
 * A DNS lookup for sockets that refuses private addresses (unless allowed). It runs when the
 * connection is made, so the address checked is the one connected to: a host whose answer changes
 * between a check and the request (DNS rebinding) cannot lead to this machine or its network.
 */
export function publicLookup(env: Record<string, string | undefined> = process.env): LookupFunction {
	// eslint-disable-next-line opencut/prefer-object-params -- the shape Node's sockets call a lookup with.
	return (hostname, options, callback) => {
		lookupCallback(hostname, { ...options, all: true }, (error, addresses: LookupAddress[]) => {
			if (error) return callback(error, "", 0);
			if (env.BOPENCUT_ALLOW_PRIVATE_URLS !== "1" && (addresses.length === 0 || addresses.some((a) => isPrivateAddress(a.address)))) {
				return callback(Object.assign(new RetrievalError(PRIVATE_LINK), { code: "EPRIVATE" }), "", 0);
			}
			if (options.all) return callback(null, addresses);
			callback(null, addresses[0].address, addresses[0].family);
		});
	};
}

/**
 * fetch over Node's own HTTP client, its connections looked up with `publicLookup`. One request, no
 * redirects followed (fetchPublic follows them itself).
 */
export function pinnedFetch(env: Record<string, string | undefined> = process.env): typeof fetch {
	const lookupPublic = publicLookup(env);
	// eslint-disable-next-line opencut/prefer-object-params -- fetch's own signature.
	return (async (input: string | URL | Request, init: RequestInit = {}) => {
		const url = new URL(input instanceof Request ? input.url : input);
		const client = url.protocol === "https:" ? https : url.protocol === "http:" ? http : null;
		if (!client) throw new RetrievalError("url must be an http(s) link");
		const headers: Record<string, string> = {};
		new Headers(init.headers).forEach((value, key) => { headers[key] = value; });
		const signal = init.signal ?? undefined;
		const method = init.method ?? "GET";
		return await new Promise<Response>((resolve, reject) => {
			const request = client.request(url, { method, headers, lookup: lookupPublic, signal }, (incoming) => {
				const responseHeaders = new Headers();
				for (const [key, value] of Object.entries(incoming.headers)) {
					for (const one of Array.isArray(value) ? value : value === undefined ? [] : [value]) responseHeaders.append(key, one);
				}
				const status = incoming.statusCode ?? 500;
				const empty = status === 204 || status === 304 || method === "HEAD";
				if (empty) incoming.resume();
				// The body streams in as it is read (paused while the reader is behind).
				const body = empty ? null : new ReadableStream<Uint8Array>({
					start(controller) {
						incoming.on("data", (chunk: Buffer) => {
							controller.enqueue(chunk);
							if ((controller.desiredSize ?? 0) <= 0) incoming.pause();
						});
						incoming.on("end", () => controller.close());
						incoming.on("error", (error) => controller.error(error));
					},
					pull() {
						incoming.resume();
					},
					cancel() {
						incoming.destroy();
					},
				});
				resolve(new Response(body, { status, statusText: incoming.statusMessage, headers: responseHeaders }));
			});
			request.on("error", (error) => reject(signal?.aborted ? signal.reason : error));
			request.end();
		});
	}) as typeof fetch;
}

/**
 * fetch that follows at most `maxRedirects` redirects itself, checking every hop with assertPublicUrl,
 * with a timeout. Use readCapped on the response to bound its size. By default each connection is
 * checked again when it is made (pinnedFetch).
 */
export async function fetchPublic(url: string, init: RequestInit & { fetchImpl?: typeof fetch; env?: Record<string, string | undefined>; timeoutMs?: number; maxRedirects?: number } = {}): Promise<Response> {
	const { env, timeoutMs = 30_000, maxRedirects = 5, signal, ...withFetch } = init;
	const { fetchImpl = pinnedFetch(env), ...rest } = withFetch;
	const timeout = AbortSignal.timeout(timeoutMs);
	const deadline = signal ? AbortSignal.any([timeout, signal]) : timeout;
	let current = url;
	let headers = new Headers(rest.headers);
	for (let hop = 0; hop <= maxRedirects; hop++) {
		checkCancelled(signal ?? undefined, "HTTP request");
		if (!isHttpUrl(current)) throw new RetrievalError("url must be an http(s) link");
		await assertPublicUrl(current, env, undefined, deadline);
		const res = await fetchImpl(current, { ...rest, headers, redirect: "manual", signal: deadline, cache: "no-store" });
		if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
			await res.body?.cancel().catch(() => {});
			const next = new URL(res.headers.get("location") as string, current);
			if (next.origin !== new URL(current).origin) {
				headers = new Headers(headers);
				headers.delete("authorization");
				headers.delete("cookie");
			}
			current = next.href;
			continue;
		}
		return res;
	}
	throw new RetrievalError("too many redirects");
}

/** The response body, refusing more than `max` bytes while it streams in. */
export async function readCapped(res: Response, max: number): Promise<Buffer> {
	const declared = Number(res.headers.get("content-length") ?? 0);
	if (declared > max) {
		await res.body?.cancel().catch(() => {});
		throw new RetrievalError(`the file is larger than ${Math.round(max / 1024 / 1024)} MB`);
	}
	if (!res.body) return Buffer.from(await res.arrayBuffer());
	const reader = res.body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		total += value.byteLength;
		if (total > max) {
			await reader.cancel().catch(() => {});
			throw new RetrievalError(`the file is larger than ${Math.round(max / 1024 / 1024)} MB`);
		}
		chunks.push(value);
	}
	return Buffer.concat(chunks);
}
