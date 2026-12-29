// The editor as an extension of a chat program that only starts programs of its own: GET /bopcut.mcpb. The file is a
// zip with a manifest and the few files that pass its calls on (bridge.js); who opens it with that program is done.

import { readFile } from "node:fs/promises";
import { crc32 } from "node:zlib";
import { notLocal } from "../server/agent-http.js";
import { TOOLS } from "../server/mcp.js";
import { refuse } from "../server/media-http.js";

/** They lie in the zip as they do here, so they find each other. */
const FILES = ["app/bridge.js", "app/place.js", "server/mcp.js"];

/** What the chat program reads: how to start the bridge, for the editor with the data of `mark`, last seen at `port`. */
const manifest = (port, mark) => ({
	manifest_version: "0.3",
	name: "bopcut",
	version: "1.0.0",
	description: "Edit video in bopcut, while it is open on this computer.",
	author: { name: "bopcut" },
	server: {
		type: "node",
		entry_point: FILES[0],
		mcp_config: { command: "node", args: [`\${__dirname}/${FILES[0]}`, "--port", String(port), "--mark", mark] },
	},
	tools: TOOLS.map(({ name, description }) => ({ name, description })),
});

/** A zip of `[name, text]`, nothing packed: it is a few kilobytes. */
export function zipOf(files) {
	const parts = [];
	const list = [];
	let at = 0;
	for (const [name, text] of files) {
		const [path, body] = [Buffer.from(name), Buffer.from(text)];
		// Version 2.0, names in UTF-8, stored, the first of January 1980.
		const about = Buffer.alloc(26);
		about.writeUInt16LE(20, 0);
		about.writeUInt16LE(0x0800, 2);
		about.writeUInt16LE(0x21, 8);
		about.writeUInt32LE(crc32(body), 10);
		about.writeUInt32LE(body.length, 14);
		about.writeUInt32LE(body.length, 18);
		about.writeUInt16LE(path.length, 22);
		const where = Buffer.alloc(14);
		where.writeUInt32LE(at, 10);
		list.push(Buffer.from("PK\x01\x02\x14\0", "latin1"), about, where, path);
		const whole = [Buffer.from("PK\x03\x04", "latin1"), about, path, body];
		parts.push(...whole);
		at += whole.reduce((sum, one) => sum + one.length, 0);
	}
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50, 0);
	end.writeUInt16LE(files.length, 8);
	end.writeUInt16LE(files.length, 10);
	end.writeUInt32LE(list.reduce((sum, one) => sum + one.length, 0), 12);
	end.writeUInt32LE(at, 16);
	return Buffer.concat([...parts, ...list, end]);
}

export function extensionHandler({ mark }) {
	return async function handle(request, response) {
		if (new URL(request.url, "http://server").pathname !== "/bopcut.mcpb") return false;
		if (notLocal(request)) refuse(response, 403, "call", "Only this computer may ask for this.");
		else if (request.method !== "GET") refuse(response, 405, "call", "Send GET.", { allow: "GET" });
		else {
			const files = await Promise.all(FILES.map(async (name) => [name, await readFile(new URL(`../${name}`, import.meta.url), "utf8")]));
			const zip = zipOf([["manifest.json", JSON.stringify(manifest(request.socket.localPort, mark), null, "\t")], ["package.json", '{ "type": "module" }\n'], ...files]);
			response.writeHead(200, { "content-type": "application/octet-stream", "content-disposition": 'attachment; filename="bopcut.mcpb"', "content-length": zip.length, "cache-control": "no-store", "x-content-type-options": "nosniff" });
			response.end(zip);
		}
		return true;
	};
}
