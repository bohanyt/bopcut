// A local HTTP proxy for tools that make their own requests: yt-dlp, and the ffmpeg it starts. It opens
// connections only to public addresses, each checked when it opens. A page, redirect, manifest or caption
// link that leads to this machine or its network is refused, however yt-dlp reached it.
// It works on plain sockets, so it behaves the same under every runtime's HTTP server. Node only.
import type { LookupAddress } from "node:dns";
import net from "node:net";
import { isPrivateAddress, publicLookup } from "./net";

export type PublicProxy = {
	/** `http://127.0.0.1:<port>`, for `--proxy` and the `*_PROXY` variables. */
	url: string;
	/** Names or addresses refused so far, each once. */
	refused: string[];
	/** True once the sites sent more than the budget; every connection is then closed and new ones refused. */
	overBudget: () => boolean;
	close: () => void;
};

const MAX_HEAD_BYTES = 64 * 1024;
// Headers about the connection to the proxy itself: not passed on.
const OWN_HEADERS = /^(connection|keep-alive|proxy-connection|proxy-authorization|upgrade)\s*:/i;

/** `host:port` of a CONNECT request, an IPv6 address in brackets. */
function authority(target: string): { host: string; port: number } | null {
	const match = /^(?:\[([0-9a-f:.]+)\]|([^:[\]/]+)):(\d{1,5})$/i.exec(target);
	const port = Number(match?.[3]);
	if (!match || !(port > 0 && port < 65536)) return null;
	return { host: match[1] ?? match[2], port };
}

/** The request's host and port, and the request to send there, for a plain `http:` request to an absolute URL. */
function forwarded({ method, target, headers }: { method: string; target: string; headers: string[] }): { host: string; port: number; head: string } | null {
	const url = URL.canParse(target) ? new URL(target) : null;
	if (url?.protocol !== "http:") return null;
	// One request per connection, so every request is checked on its own.
	const kept = [...headers.filter((line) => !OWN_HEADERS.test(line)), "Connection: close"];
	return {
		host: url.hostname.replace(/^\[(.*)\]$/, "$1"),
		port: Number(url.port || 80),
		head: `${method} ${url.pathname}${url.search} HTTP/1.1\r\n${kept.join("\r\n")}\r\n\r\n`,
	};
}

/**
 * Starts the proxy on a free loopback port. `CONNECT` tunnels carry https (TLS stays between the tool
 * and the site); plain `http:` requests to absolute URLs are passed on, one per connection.
 * `maxBytes` caps what all sites together send back (TLS bytes for a tunnel); past it every connection
 * is closed and `onOverBudget` runs once.
 */
export async function startPublicProxy({ env = process.env, maxBytes = Infinity, onOverBudget }: {
	env?: Record<string, string | undefined>;
	maxBytes?: number;
	onOverBudget?: () => void;
} = {}): Promise<PublicProxy> {
	const lookup = publicLookup(env);
	const refused: string[] = [];
	const sockets = new Set<net.Socket>();
	const track = (socket: net.Socket) => {
		sockets.add(socket);
		socket.once("close", () => sockets.delete(socket));
	};
	let received = 0;
	let over = false;
	const count = (chunk: Buffer) => {
		received += chunk.length;
		if (over || received <= maxBytes) return;
		over = true;
		for (const socket of sockets) socket.destroy();
		onOverBudget?.();
	};

	/** Connects to a public address of `host` (each checked address in turn), or answers the client. */
	const connectPublic = ({ client, host, port, opened }: { client: net.Socket; host: string; port: number; opened: (upstream: net.Socket) => void }) => {
		const answer = (status: string) => client.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
		const tryEach = (addresses: LookupAddress[]) => {
			if (client.destroyed) return;
			const [first, ...rest] = addresses;
			if (!first) return answer("502 Bad Gateway");
			// The address just checked, so nothing is looked up again.
			const upstream = net.connect({ host: first.address, port });
			track(upstream);
			let connected = false;
			upstream.once("connect", () => {
				connected = true;
				opened(upstream);
				upstream.on("data", count);
				upstream.pipe(client);
				client.pipe(upstream);
			});
			upstream.on("error", () => {
				if (connected) client.destroy();
				else tryEach(rest);
			});
			upstream.once("close", () => {
				if (connected) client.destroy();
			});
			client.once("close", () => upstream.destroy());
		};
		const family = net.isIP(host);
		// Sockets skip the lookup for an address written out, so those are checked here.
		if (family !== 0) {
			if (env.BOPENCUT_ALLOW_PRIVATE_URLS !== "1" && isPrivateAddress(host)) {
				if (!refused.includes(host)) refused.push(host);
				return answer("403 Forbidden");
			}
			return tryEach([{ address: host, family }]);
		}
		lookup(host, { all: true }, (error: NodeJS.ErrnoException | null, addresses) => {
			if (error?.code === "EPRIVATE" && !refused.includes(host)) refused.push(host);
			if (error) answer(error.code === "EPRIVATE" ? "403 Forbidden" : "502 Bad Gateway");
			else tryEach(Array.isArray(addresses) ? addresses : []);
		});
	};

	const server = net.createServer((client) => {
		if (over) return client.destroy();
		track(client);
		client.on("error", () => client.destroy());
		let head = Buffer.alloc(0);
		const onData = (chunk: Buffer) => {
			head = Buffer.concat([head, chunk]);
			const end = head.indexOf("\r\n\r\n");
			if (end === -1) {
				if (head.length > MAX_HEAD_BYTES) client.destroy();
				return;
			}
			client.off("data", onData);
			client.pause();
			// Bytes after the head are the start of the tunnel or of the request's body.
			const after = head.subarray(end + 4);
			const [line = "", ...headers] = head.subarray(0, end).toString("latin1").split("\r\n");
			const request = /^([A-Z]+) (\S+) HTTP\/1\.[01]$/.exec(line);
			const bad = () => client.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
			if (!request) return bad();
			const [, method, target] = request;
			if (method === "CONNECT") {
				const place = authority(target);
				if (!place) return bad();
				return connectPublic({ client, ...place, opened: (upstream) => {
					client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
					if (after.length > 0) upstream.write(after);
				} });
			}
			const plain = forwarded({ method, target, headers });
			if (!plain) return bad();
			connectPublic({ client, host: plain.host, port: plain.port, opened: (upstream) => {
				upstream.write(Buffer.from(plain.head, "latin1"));
				if (after.length > 0) upstream.write(after);
			} });
		};
		client.on("data", onData);
	});
	await new Promise<void>((resolve, reject) => {
		server.once("error", reject);
		server.listen(0, "127.0.0.1", () => resolve());
	});
	const address = server.address();
	if (!address || typeof address === "string") throw new Error("the proxy did not get a port");
	return {
		url: `http://127.0.0.1:${address.port}`,
		refused,
		overBudget: () => over,
		close: () => {
			server.close();
			for (const socket of sockets) socket.destroy();
		},
	};
}

/** Variables that point a tool and its helpers at `url`, and clear any proxy they would use instead. */
export function proxyEnv({ url, platform = process.platform }: { url: string; platform?: NodeJS.Platform }): Record<string, string> {
	const names = ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY"];
	// Windows variables ignore case: one spelling each.
	const spelled = platform === "win32" ? names : [...names, ...names.map((name) => name.toLowerCase())];
	return Object.fromEntries(spelled.map((name) => [name, name.toUpperCase() === "NO_PROXY" ? "" : url]));
}
