// The server of the steps for the checks: the real one (server/server.js) on the module of `core`,
// with its projects in a folder that goes when the checks end. It can be stopped and started, as a
// server that is updated or fell over is.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Host } from "../../web/host/host.js";
import { toText } from "../../web/host/message.js";
import { compile } from "../../web/host/module.js";
import {
	handler,
	httpLink,
	makeProject,
	mediaHandler,
	Seat,
	startRooms,
} from "../../server/server.js";

const PREFIX = "/steps";
const encoder = new TextEncoder();

/** `wasm` is the file of the module of `core`. */
export async function startSteps(wasm) {
	const bytes = fs.readFileSync(wasm);
	const compiled = await compile(bytes);
	const root = fs
		.mkdtempSync(path.join(os.tmpdir(), "steps-"))
		.replaceAll("\\", "/");
	let rooms = await startRooms({ wasm: bytes, root });
	let take = handler(rooms, { prefix: PREFIX });
	let address = "";
	const seats = [];
	/** The files of each project's bin, by its id, as the server keeps them. */
	const bins = new Map();
	const giveFile = mediaHandler({
		files: {
			outside: { kept: (id) => ({ files: bins.get(id) ?? [] }) },
			gone: ({ files }) => files.filter((file) => !fs.existsSync(file.path)).map((file) => file.id),
			find: async (_, path) => path,
		},
	});
	/** The connections of who listens or sends, to cut them when the server stops. */
	const sockets = new Set();
	return {
		root,
		/** Where the steps are. lib/server.mjs gives the address it serves at. */
		at(base) {
			address = `${base.replace(/\/+$/, "")}${PREFIX}`;
		},
		address: () => address,
		/** For lib/server.mjs. While the server is stopped, who asks is cut off. */
		handle(request, response) {
			const { pathname } = new URL(request.url, "http://localhost");
			if (pathname.startsWith("/media/")) return giveFile(request, response);
			if (pathname !== PREFIX && !pathname.startsWith(`${PREFIX}/`))
				return false;
			if (!take) {
				request.socket.destroy();
				return true;
			}
			const { socket } = request;
			sockets.add(socket);
			socket.once("close", () => sockets.delete(socket));
			return take(request, response);
		},
		/** A new project of the server with this text. */
		make: (id, text) => makeProject(`${root}/${id}`, encoder.encode(text)),
		/** Puts files into the bin of a project: `{ id, name, kind, duration, bytes }`, or no bytes for one that is gone. */
		fill(id, files) {
			bins.set(
				id,
				files.map(({ bytes, ...file }) => {
					const at = `${root}/${id}-${file.name}`;
					if (bytes) fs.writeFileSync(at, bytes);
					return { ...file, path: at };
				}),
			);
		},
		/** The text of a project as it is on the disk. */
		stored: (id) => fs.readFileSync(`${root}/${id}/project.json`, "utf8"),
		async stop() {
			take = null;
			for (const socket of sockets) socket.destroy();
			await rooms.close();
			rooms = null;
		},
		async start() {
			rooms = await startRooms({ wasm: bytes, root });
			take = handler(rooms, { prefix: PREFIX });
		},
		/**
		 * A writer that is no page: an agent, with the operations of blood/agent. It reaches the
		 * server over HTTP like a page. `seat.tells` holds what it was told.
		 */
		async agent(id, writer) {
			const tells = [];
			const seat = new Seat({
				host: new Host(compiled),
				link: httpLink(address, id),
				writer,
				mode: "strict",
				onTell: (told) => tells.push(told),
			});
			seat.tells = tells;
			seat.text = () => toText(seat.host.save({ length: true }).text);
			seats.push(seat);
			await seat.join();
			return seat;
		},
		async close() {
			for (const seat of seats) seat.leave();
			await rooms?.close();
			fs.rmSync(root, { recursive: true, force: true });
		},
	};
}
