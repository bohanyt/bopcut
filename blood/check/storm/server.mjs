// The editor's server for the storm (run.mjs), as app/app.js starts it, in a process that can fall at any moment:
//   node check/storm/server.mjs DATA PORT MODULES       MODULES is a folder with core.wasm, reel.wasm and editor.wasm
// It hears from who started it:
//   { clock: MS }       the clock of this computer is so much off from now on
//   { killAfter: N }    the process is killed when it has written N more bytes to files, in the middle of that write
//   { failFor: MS }     every write fails for so long, as on a disk that is full
//   { deaf: MS }        for so long what it is asked is done, and every connection ends before the answer
//   { stop: true }      it ends as when the person ends it
// STORM_CLOCK and STORM_KILL say the first two before it starts.
// Every write goes through here, those that wait for the disk and those that don't.
import fs from "node:fs";
import http from "node:http";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";

// The files have no package.json that says what they are: Node tells so every time.
process.removeAllListeners("warning");

const [, , data, port, modules] = process.argv;

// The clock ---------------------------------------------------------------------------------------

const RealDate = Date;
let off = Number(process.env.STORM_CLOCK ?? 0);
globalThis.Date = class Date extends RealDate {
	constructor(...given) {
		super(...(given.length ? given : [RealDate.now() + off]));
	}
	static now() {
		return RealDate.now() + off;
	}
};

// The writes --------------------------------------------------------------------------------------

/** How many bytes may still be written before the process dies. */
let left = Number(process.env.STORM_KILL ?? Number.POSITIVE_INFINITY);
/** Until when every write fails. */
let failing = 0;
const die = () => {
	process.kill(process.pid, "SIGKILL");
	// The signal may take a moment: nothing more is done here.
	for (;;);
};
const bytesOf = (data, encoding) => (typeof data === "string" ? Buffer.from(data, typeof encoding === "string" ? encoding : (encoding?.encoding ?? "utf8")) : Buffer.from(data.buffer ?? data, data.byteOffset ?? 0, data.byteLength));
const full = () => Object.assign(Error("ENOSPC: no space left on device, write"), { code: "ENOSPC", errno: -28, syscall: "write" });
/** Before `bytes` are written: what may be written of them, or null for all. */
const allowed = (length) => {
	if (RealDate.now() < failing) throw full();
	if (length < left) return void (left -= length);
	return left;
};

const { open } = fs.promises;
fs.promises.open = async (...given) => {
	const file = await open(...given);
	const { write, writeFile } = file;
	// The position of the writes that name none.
	file.write = async (bytes, offset = 0, length = bytes.length - offset, position = null) => {
		const part = allowed(length);
		if (part !== undefined) {
			fs.writeSync(file.fd, bytes, offset, part, position);
			die();
		}
		return write.call(file, bytes, offset, length, position);
	};
	file.writeFile = async (content, options) => {
		const bytes = bytesOf(content, options);
		const part = allowed(bytes.length);
		if (part !== undefined) {
			fs.writeSync(file.fd, bytes, 0, part);
			die();
		}
		return writeFile.call(file, bytes);
	};
	return file;
};
const { writeFile } = fs.promises;
fs.promises.writeFile = async (path, content, options) => {
	const bytes = typeof content === "string" || ArrayBuffer.isView(content) ? bytesOf(content, options) : null;
	const part = bytes ? allowed(bytes.length) : undefined;
	if (part !== undefined) {
		realWriteFileSync(path, bytes.subarray(0, part));
		die();
	}
	return writeFile(path, content, options);
};
const realWriteFileSync = fs.writeFileSync;
fs.writeFileSync = (path, content, options) => {
	const bytes = bytesOf(content, options);
	const part = allowed(bytes.length);
	if (part !== undefined) {
		realWriteFileSync(path, bytes.subarray(0, part));
		die();
	}
	return realWriteFileSync(path, content, options);
};
/** What is sent to the server as a file goes through a stream. */
const { createWriteStream } = fs;
fs.createWriteStream = (...given) => {
	const out = createWriteStream(...given);
	const write = out._write.bind(out);
	out._writev = undefined;
	out._write = (bytes, encoding, done) => {
		let part;
		try {
			part = allowed(bytes.length);
		} catch (error) {
			return done(error);
		}
		if (part === undefined) return write(bytes, encoding, done);
		write(bytes.subarray(0, part), encoding, die);
	};
	return out;
};
syncBuiltinESMExports();

// The connections ---------------------------------------------------------------------------------

/** Until when no answer about steps goes out. */
let deafUntil = 0;
const listening = new Set();
const { end } = http.ServerResponse.prototype;
http.ServerResponse.prototype.end = function (...given) {
	if (RealDate.now() < deafUntil && this.req.method === "POST" && this.req.url.startsWith("/steps/")) return this.destroy();
	return end.apply(this, given);
};
const { emit } = http.Server.prototype;
http.Server.prototype.emit = function (name, ...given) {
	if (name === "upgrade") {
		const [, socket] = given;
		listening.add(socket);
		socket.once("close", () => listening.delete(socket));
	}
	return emit.call(this, name, ...given);
};

// The editor ----------------------------------------------------------------------------------------

const { start } = await import("../../app/app.js");
const editor = await start({
	data,
	port,
	modules: { core: join(modules, "core.wasm"), reel: join(modules, "reel.wasm"), editor: join(modules, "editor.wasm") },
	packages: process.env.PACKAGES,
});
process.on("message", async ({ clock, killAfter, failFor, deaf, stop }) => {
	if (clock !== undefined) off = clock;
	if (killAfter !== undefined) left = killAfter;
	if (failFor !== undefined) failing = RealDate.now() + failFor;
	if (deaf !== undefined) {
		deafUntil = RealDate.now() + deaf;
		// What is being listened to ends a little later: a step may be on its way out.
		if (deaf) setTimeout(() => listening.forEach((socket) => socket.destroy()), 50);
	}
	if (stop) {
		await editor.stop();
		process.exit(0);
	}
	process.send({ done: true });
});
process.on("disconnect", () => process.exit(0));
process.send({ at: editor.at });
