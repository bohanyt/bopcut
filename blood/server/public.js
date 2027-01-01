// Which addresses the server fetches from: public ones only. A link somebody sends an agent must not
// reach this computer or the network it is in, whatever it is redirected to and whatever its name
// answers the second time. So the check is made where a connection opens, and the programs that
// fetch (yt-dlp, and the FFmpeg it starts) are sent through `Gate`, a proxy that makes it for them
// and counts what comes in.

import { lookup as systemLookup } from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { Refusal } from "./refusal.js";

const NOT_PUBLIC = [
	["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
	["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
	["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
];
const list = new net.BlockList();
for (const [from, bits] of NOT_PUBLIC) list.addSubnet(from, bits, "ipv4");

/** The eight parts of an IPv6 address as numbers. */
function partsOf(address) {
	let text = address.replace(/%.*$/, "").toLowerCase();
	const four = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text);
	if (four) {
		const [a, b, c, d] = four.slice(1).map(Number);
		text = `${text.slice(0, four.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
	}
	const [head, tail] = text.split("::");
	const read = (half) => (half ? half.split(":").map((part) => Number.parseInt(part, 16)) : []);
	if (tail === undefined) return read(head);
	const [first, last] = [read(head), read(tail)];
	return [...first, ...Array(8 - first.length - last.length).fill(0), ...last];
}

/** Whether an address, as numbers, is one of the open internet. An IPv4 address inside an IPv6 one counts as itself. */
export function isPublic(address) {
	const kind = net.isIP(address);
	if (kind === 4) return !list.check(address, "ipv4");
	if (kind !== 6) return false;
	const parts = partsOf(address);
	const four = (high, low) => isPublic([high >> 8, high & 255, low >> 8, low & 255].join("."));
	const none = (from, to) => parts.slice(from, to).every((part) => part === 0);
	if (none(0, 5) && (parts[5] === 0xffff || parts[5] === 0)) return four(parts[6], parts[7]);
	if (parts[0] === 0x64 && parts[1] === 0xff9b) return none(2, 6) && four(parts[6], parts[7]);
	if (parts[0] === 0x2002) return four(parts[1], parts[2]);
	// What is given out to the open internet is 2000::/3; of it these are not: Teredo, and the examples.
	if ((parts[0] & 0xe000) !== 0x2000) return false;
	return !(parts[0] === 0x2001 && (parts[1] === 0 || parts[1] === 0xdb8));
}

const notPublic = (host) => Object.assign(new Refusal("call", `"${host}" is no public address: a link has to lead to the open internet.`), { code: "ENOTPUBLIC" });

/** A `lookup` for node's connections that answers only public addresses, and fails when a name has none. `allowed` is for the checks. */
export function publicLookup(lookup = systemLookup, allowed = isPublic) {
	return (host, options, done) => {
		lookup(host, { ...options, all: true }, (error, found) => {
			if (error) return done(error);
			const open = found.filter(({ address }) => allowed(address));
			if (!open.length) return done(notPublic(host));
			if (options.all) done(null, open);
			else done(null, open[0].address, open[0].family);
		});
	};
}

/** A link as it may be fetched: http or https, without a password in it, and no address that is not public. */
export function linkOf(text, anywhere = false) {
	let url;
	try {
		url = new URL(String(text).trim());
	} catch {
		throw new Refusal("call", '"url" is a link, as "url":"https://example.com/watch?v=1".');
	}
	if (!/^https?:$/.test(url.protocol) || url.username || url.password) throw new Refusal("call", '"url" is a link that begins with https:// or http://, without a password in it.');
	const host = url.hostname.replace(/^\[|\]$/g, "");
	// A connection to an address in numbers asks nobody for it, so it is looked at here.
	if (!anywhere && net.isIP(host) && !isPublic(host)) throw notPublic(host);
	return url;
}

/**
 * Fetches a link, following redirects, each checked. Answers `{ url, bytes }`: where it led to and what
 * came. `most`: the largest answer that is taken; `heard(bytes)` is told of each part of it. `mayAsk(host, url)`: only these
 * hosts are asked. What a site refuses with has the number of its answer as `status`.
 */
export async function fetchPublic(address, { lookup, anywhere = false, most = 256 << 20, signal, headers = {}, heard = () => {}, timeout = 30000, mayAsk = () => true } = {}) {
	let url = linkOf(address, anywhere);
	for (let turn = 0; turn < 6; turn += 1) {
		if (!mayAsk(url.hostname, url)) throw new Refusal("call", `This leads to "${url.hostname}", where nothing is fetched from.`);
		const answer = await new Promise((done, fail) => {
			const asked = (url.protocol === "https:" ? https : http).get(url, { signal, timeout, headers, ...(!anywhere && { lookup: publicLookup(lookup) }) }, done);
			asked.on("error", fail);
			asked.on("timeout", () => asked.destroy(Error("the site did not answer in time")));
		});
		const { statusCode: status } = answer;
		if (status >= 300 && status < 400 && answer.headers.location) {
			answer.destroy();
			url = linkOf(new URL(answer.headers.location, url).href, anywhere);
			continue;
		}
		if (status !== 200 && status !== 206) {
			answer.destroy();
			throw Object.assign(new Refusal("call", `${url.hostname} answered ${status}.`), { status });
		}
		const parts = [];
		let size = 0;
		for await (const part of answer) {
			size += part.length;
			heard(part.length);
			if (size > most) {
				answer.destroy();
				throw new Refusal("call", `${url.hostname} sent more than ${Math.round(most / 1048576)} MB.`);
			}
			parts.push(part);
		}
		return { url: url.href, bytes: Buffer.concat(parts) };
	}
	throw new Refusal("call", "The link leads from one address to the next without an end.");
}

/** A proxy on this computer, for one program: it connects to public addresses only, and stops after `most` bytes. */
export class Gate {
	/** How many bytes the sites have sent. */
	bytes = 0;
	/** Why the gate closed or refused, for the message to the person. */
	why = null;
	#server;
	#open = new Set();

	constructor({ lookup, allowed, most = Infinity } = {}) {
		this.most = most;
		this.lookup = publicLookup(lookup, allowed);
		this.#server = http.createServer((request, response) => this.#plain(request, response));
		this.#server.on("connect", (request, socket, head) => this.#tunnel(request, socket, head));
		this.#server.on("connection", (socket) => this.#keep(socket));
	}

	/** Starts, and answers the address of the proxy. */
	async start() {
		await new Promise((done, fail) => {
			this.#server.once("error", fail);
			this.#server.listen(0, "127.0.0.1", done);
		});
		this.#server.unref();
		return `http://127.0.0.1:${this.#server.address().port}`;
	}

	close() {
		this.#server.close();
		for (const socket of this.#open) socket.destroy();
	}

	#keep(socket) {
		this.#open.add(socket);
		socket.on("close", () => this.#open.delete(socket));
		socket.on("error", () => {});
	}

	#count(size) {
		this.bytes += size;
		if (this.bytes <= this.most || this.why) return;
		this.why = `it is larger than ${Math.round(this.most / 1048576)} MB`;
		this.close();
	}

	#refused(host, error) {
		if (error?.code === "ENOTPUBLIC") this.why ??= `it leads to "${host}", which is no public address`;
	}

	/** For https: the bytes go through as they are. */
	#tunnel(request, socket, head) {
		let url;
		try {
			url = linkOf(`https://${request.url}`);
		} catch (error) {
			this.#refused(request.url, error);
			return socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
		}
		const host = url.hostname.replace(/^\[|\]$/g, "");
		const site = net.connect({ host, port: Number(url.port) || 443, lookup: this.lookup }, () => {
			socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
			if (head.length) site.write(head);
			site.pipe(socket);
			socket.pipe(site);
		});
		this.#keep(site);
		site.on("data", (part) => this.#count(part.length));
		site.on("error", (error) => {
			this.#refused(host, error);
			if (site.connecting || !site.bytesRead) socket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
			else socket.destroy();
		});
		site.on("close", () => socket.destroy());
		socket.on("close", () => site.destroy());
	}

	/** For http: the request is made again, to the address that was checked. */
	#plain(request, response) {
		let url;
		try {
			// A page that calls the proxy as a site sends no whole address, and gets nothing.
			url = linkOf(request.url);
		} catch (error) {
			this.#refused(request.url, error);
			response.writeHead(403).end();
			return;
		}
		const { "proxy-connection": _, "proxy-authorization": __, ...headers } = request.headers;
		const asked = http.request(url, { method: request.method, headers, lookup: this.lookup }, (answer) => {
			response.writeHead(answer.statusCode, answer.headers);
			answer.on("data", (part) => this.#count(part.length));
			answer.on("error", () => response.destroy());
			answer.pipe(response);
		});
		asked.on("error", (error) => {
			this.#refused(url.hostname, error);
			if (response.headersSent) response.destroy();
			else response.writeHead(502).end();
		});
		response.on("close", () => asked.destroy());
		request.pipe(asked);
	}
}
