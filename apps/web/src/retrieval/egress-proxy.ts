// A local HTTP proxy for tools that make their own requests: yt-dlp, and the ffmpeg it starts. It opens
// connections only to public addresses, each checked when it opens. A page, redirect, manifest or caption
// link that leads to this machine or its network is refused, however yt-dlp reached it.
// Node only.
import type { IncomingHttpHeaders } from "node:http";
import http from "node:http";
import net from "node:net";
import type { LookupAddress } from "node:dns";
import { isPrivateAddress, publicLookup } from "./net";

export type PublicProxy = {
	/** `http://127.0.0.1:<port>`, for `--proxy` and the `*_PROXY` variables. */
	url: string;
	/** Names or addresses refused so far, each once. */
	refused: string[];
	close: () => void;
};

// Headers for one hop only: not passed on in either direction.
const HOP_HEADERS = new Set(["connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "proxy-connection", "te", "trailer", "transfer-encoding", "upgrade"]);

function endToEnd(headers: IncomingHttpHeaders): IncomingHttpHeaders {
	return Object.fromEntries(Object.entries(headers).filter(([name]) => !HOP_HEADERS.has(name)));
}

/** `host:port` of a CONNECT request, an IPv6 address in brackets. */
function authority(target: string): { host: string; port: number } | null {
	const match = /^(?:\[([0-9a-f:.]+)\]|([^:[\]/]+)):(\d{1,5})$/i.exec(target);
	const port = Number(match?.[3]);
	if (!match || !(port > 0 && port < 65536)) return null;
	return { host: match[1] ?? match[2], port };
}

/**
 * Starts the proxy on a free loopback port. Plain `http:` requests are forwarded (absolute URLs);
 * anything else goes through `CONNECT` tunnels, so TLS stays between the tool and the site.
 */
export async function startPublicProxy(env: Record<string, string | undefined> = process.env): Promise<PublicProxy> {
	const lookup = publicLookup(env);
	const refused: string[] = [];
	const sockets = new Set<net.Socket>();
	const track = (socket: net.Socket) => {
		sockets.add(socket);
		socket.once("close", () => sockets.delete(socket));
	};
	const refuse = (host: string) => {
		if (!refused.includes(host)) refused.push(host);
	};
	// Sockets skip the lookup for an address written out, so those are checked here.
	const literalRefused = (host: string) => net.isIP(host) !== 0 && env.BOPENCUT_ALLOW_PRIVATE_URLS !== "1" && isPrivateAddress(host);

	const server = http.createServer((request, response) => {
		const target = URL.canParse(request.url ?? "") ? new URL(request.url ?? "") : null;
		if (target?.protocol !== "http:") {
			response.writeHead(400).end();
			return;
		}
		const host = target.hostname.replace(/^\[(.*)\]$/, "$1");
		if (literalRefused(host)) {
			refuse(host);
			response.writeHead(403).end();
			return;
		}
		const upstream = http.request(target, { method: request.method, headers: endToEnd(request.headers), lookup, agent: false }, (answer) => {
			response.writeHead(answer.statusCode ?? 502, answer.statusMessage, endToEnd(answer.headers));
			answer.pipe(response);
		});
		upstream.on("socket", track);
		upstream.on("error", (error: NodeJS.ErrnoException) => {
			if (error.code === "EPRIVATE") refuse(host);
			if (!response.headersSent) response.writeHead(error.code === "EPRIVATE" ? 403 : 502);
			response.end();
		});
		response.on("close", () => upstream.destroy());
		request.pipe(upstream);
	});
	server.on("connection", track);
	server.on("connect", (request: http.IncomingMessage, client: net.Socket, head: Buffer) => {
		const target = authority(request.url ?? "");
		client.on("error", () => client.destroy());
		if (!target) {
			client.end("HTTP/1.1 400 Bad Request\r\n\r\n");
			return;
		}
		// The checked addresses in turn (a name may list an IPv6 address this network cannot reach), so
		// nothing is looked up again.
		const open = (addresses: LookupAddress[]) => {
			if (client.destroyed) return;
			const [first, ...rest] = addresses;
			if (!first) {
				client.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
				return;
			}
			const upstream = net.connect({ host: first.address, port: target.port });
			track(upstream);
			let connected = false;
			upstream.once("connect", () => {
				connected = true;
				client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
				if (head.length > 0) upstream.write(head);
				upstream.pipe(client);
				client.pipe(upstream);
			});
			upstream.on("error", () => {
				if (connected) client.destroy();
				else open(rest);
			});
			upstream.once("close", () => {
				if (connected) client.destroy();
			});
			client.once("close", () => upstream.destroy());
		};
		const answer = ({ error, addresses }: { error: NodeJS.ErrnoException | null; addresses: LookupAddress[] }) => {
			if (error?.code === "EPRIVATE") refuse(target.host);
			if (error) client.end(error.code === "EPRIVATE" ? "HTTP/1.1 403 Forbidden\r\n\r\n" : "HTTP/1.1 502 Bad Gateway\r\n\r\n");
			else open(addresses);
		};
		if (literalRefused(target.host)) answer({ error: Object.assign(new Error("private address"), { code: "EPRIVATE" }), addresses: [] });
		else if (net.isIP(target.host) !== 0) answer({ error: null, addresses: [{ address: target.host, family: net.isIP(target.host) }] });
		else lookup(target.host, { all: true }, (error, addresses) => answer({ error, addresses: Array.isArray(addresses) ? addresses : [] }));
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
