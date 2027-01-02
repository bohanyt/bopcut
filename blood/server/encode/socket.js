// The server's end of a WebSocket that a page sends many bytes through (RFC 6455), with nothing but the runtime. What
// comes is unmasked where it lies and handed on in the pieces the network gives it in: no message is kept, however large.
//
//   const way = listen(request, socket, { bytes, text, over });   // from the "upgrade" of node:http; null: no such question
//   way.send(bytesOrText)
//   way.close()                          // says goodbye, after what was sent
//
// `bytes(part)` gets what comes, `text(words)` a short message, and `over()` comes once, when the other end is gone, whoever
// ended it. Reading never rests: a socket that is not read does not notice that the page went away. So the two agree
// among themselves how much may be on its way.

import { createHash } from "node:crypto";

const NAME = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const [MORE, TEXT, BYTES, GOODBYE] = [0, 1, 2, 8];
/** More than this is no short message. */
const LONGEST = 4096;
/** So long a page may take to answer a goodbye, in milliseconds. */
const LINGER = 5000;

/** What stands before a message of so many bytes. */
function headOf(kind, length) {
	const head = Buffer.alloc(length < 126 ? 2 : length > 0xffff ? 10 : 4);
	head[0] = 0x80 | kind;
	head[1] = length < 126 ? length : length > 0xffff ? 127 : 126;
	if (length > 0xffff) head.writeBigUInt64BE(BigInt(length), 2);
	else if (length > 125) head.writeUInt16BE(length, 2);
	return head;
}

/** Takes the mask off a piece that begins `at` bytes after the message did, four bytes at once where they lie so. */
export function unmask(part, mask, at) {
	let i = 0;
	for (; i < part.length && (part.byteOffset + i) % 4; i++) part[i] ^= mask[(at + i) & 3];
	// A piece can end before the next four begin.
	if (i === part.length) return;
	const word = new Uint32Array(Uint8Array.of(...[0, 1, 2, 3].map((k) => mask[(at + i + k) & 3])).buffer)[0];
	const words = new Uint32Array(part.buffer, part.byteOffset + i, (part.length - i) >> 2);
	for (let k = 0; k < words.length; k++) words[k] ^= word;
	for (i += words.length * 4; i < part.length; i++) part[i] ^= mask[(at + i) & 3];
}

export function listen(request, socket, { bytes, text, over }) {
	const { upgrade, "sec-websocket-key": key, "sec-websocket-version": version } = request.headers;
	socket.on("error", () => {});
	if (request.method !== "GET" || String(upgrade).toLowerCase() !== "websocket" || !key || version !== "13") {
		socket.end("HTTP/1.1 400 Bad Request\r\nconnection: close\r\ncontent-length: 0\r\n\r\n", () => socket.destroy());
		return null;
	}
	socket.setTimeout(0);
	socket.setNoDelay(true);
	socket.write(`HTTP/1.1 101 Switching Protocols\r\nupgrade: websocket\r\nconnection: Upgrade\r\nsec-websocket-accept: ${createHash("sha1").update(key + NAME).digest("base64")}\r\n\r\n`);
	let isClosed = false;
	/** The bytes of a head that has not come whole yet, and how long it gets. */
	let head = [];
	let needs = 2;
	/** Of the message that comes: its kind, its mask, how many bytes came, and how many are still to come. */
	let kind = BYTES;
	let mask = null;
	let at = 0;
	let left = 0;
	let words = [];

	const close = () => {
		if (isClosed) return;
		isClosed = true;
		if (!socket.destroyed) socket.end(headOf(GOODBYE, 0));
		setTimeout(() => socket.destroy(), LINGER).unref?.();
	};
	const whole = () => {
		if (kind !== TEXT) return;
		const said = Buffer.concat(words).toString("utf8");
		words = [];
		text(said);
	};
	socket.on("data", (data) => {
		for (let from = 0; from < data.length && !isClosed; ) {
			if (!left) {
				head.push(data[from++]);
				if (head.length === 2) needs = { 127: 14, 126: 8 }[head[1] & 127] ?? 6;
				if (head.length < needs) continue;
				const all = Buffer.from(head);
				head = [];
				needs = 2;
				const short = all[1] & 127;
				left = short === 127 ? Number(all.readBigUInt64BE(2)) : short === 126 ? all.readUInt16BE(2) : short;
				const now = all[0] & 15;
				if (now === GOODBYE || !(all[1] & 128)) return close();
				if (now !== MORE) kind = now;
				mask = all.subarray(all.length - 4);
				at = 0;
				if (!left) whole();
				continue;
			}
			const part = data.subarray(from, from + Math.min(left, data.length - from));
			unmask(part, mask, at);
			at += part.length;
			from += part.length;
			left -= part.length;
			if (kind === BYTES) bytes(part);
			else if (kind === TEXT && at <= LONGEST) words.push(Buffer.from(part));
			if (!left) whole();
		}
	});
	socket.on("end", close);
	socket.once("close", () => {
		isClosed = true;
		over();
	});
	return {
		send(what) {
			if (isClosed || socket.destroyed) return;
			const body = typeof what === "string" ? Buffer.from(what) : what;
			socket.cork();
			socket.write(headOf(typeof what === "string" ? TEXT : BYTES, body.length));
			socket.write(body);
			socket.uncork();
		},
		close,
	};
}
