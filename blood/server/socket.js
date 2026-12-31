// A connection that stays open for what the server has to tell a page, as a WebSocket: the least of RFC 6455 that this
// takes, with nothing but the runtime. A browser keeps six connections to one address, for all of its tabs together. A
// plain answer that stays open takes one of them, so with six projects open nothing in any tab reached the server any
// more. Sockets are not counted there.
//
//   const out = taken(request, socket);   // from the "upgrade" of node:http. null: it was no such question, and is answered
//   out.write(bytes)                      // one message; false while it waits to go out
//   out.end()                             // says goodbye
//
// It only sends. The page has nothing to say here but its own goodbye.

import { createHash } from "node:crypto";
import { STATUS_CODES } from "node:http";

const NAME = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const [BYTES, GOODBYE] = [0x82, 0x88];
/** So long a page may take to answer a goodbye, in milliseconds. */
const LINGER = 5000;

/** Ends a question for a socket with a plain answer. */
export function turnedAway(socket, status) {
	socket.on("error", () => {});
	socket.end(`HTTP/1.1 ${status} ${STATUS_CODES[status]}\r\nconnection: close\r\ncontent-length: 0\r\n\r\n`, () => socket.destroy());
}

/** What stands before a message of so many bytes. */
function headOf(kind, length) {
	if (length < 126) return Uint8Array.of(kind, length);
	const large = length > 0xffff;
	const head = new DataView(new ArrayBuffer(large ? 10 : 4));
	head.setUint8(0, kind);
	head.setUint8(1, large ? 127 : 126);
	if (large) head.setBigUint64(2, BigInt(length));
	else head.setUint16(2, length);
	return new Uint8Array(head.buffer);
}

export function taken(request, socket) {
	const { upgrade, "sec-websocket-key": key, "sec-websocket-version": version } = request.headers;
	if (request.method !== "GET" || String(upgrade).toLowerCase() !== "websocket" || !key || version !== "13") {
		turnedAway(socket, 400);
		return null;
	}
	socket.on("error", () => {});
	socket.setTimeout(0);
	socket.setNoDelay(true);
	const word = createHash("sha1").update(key + NAME).digest("base64");
	socket.write(`HTTP/1.1 101 Switching Protocols\r\nupgrade: websocket\r\nconnection: Upgrade\r\nsec-websocket-accept: ${word}\r\n\r\n`);
	let over = false;
	const end = () => {
		if (over) return;
		over = true;
		if (!socket.destroyed) socket.end(headOf(GOODBYE, 0));
		setTimeout(() => socket.destroy(), LINGER).unref?.();
	};
	socket.on("data", end);
	socket.on("end", end);
	return {
		write(bytes) {
			if (over || socket.destroyed) return true;
			socket.cork();
			socket.write(headOf(BYTES, bytes.length));
			const goes = socket.write(bytes);
			socket.uncork();
			return goes;
		},
		end,
		destroy: () => socket.destroy(),
		on: (name, listener) => socket.on(name, listener),
		get writableLength() {
			return socket.writableLength;
		},
		get destroyed() {
			return over || socket.destroyed;
		},
	};
}
