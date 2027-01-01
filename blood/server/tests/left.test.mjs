// A page that is killed while it sends something: the server does not wait for the rest for ever, whenever that was. Else it
// would count as work that goes on, and neither an update nor the window of the editor would get its turn.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import { busyBy } from "../../app/updates-http.js";
import { bodyOf } from "../http.js";
import { store } from "../media-http.js";
import { sleep, tempRoot, until } from "./setup.mjs";

test("who leaves in the middle of a message or a file is not waited for", { timeout: 30000 }, async (t) => {
	const folder = await tempRoot();
	const requests = busyBy();
	const ended = [];
	const reads = {
		message: async (request) => void (await bodyOf(request, null, 1000)),
		file: (request, name) => store(request, join(folder, name)),
	};
	const [handle] = requests.through([
		async (request, response) => {
			const [, , what, wait] = request.url.split("/");
			await sleep(Number(wait));
			const name = `${what}-${ended.length}`;
			const how = await reads[what](request, name).then(() => "whole", (error) => error.message);
			ended.push(`${what} ${how}`);
			response.end(how);
			return true;
		},
	]);
	const server = http.createServer((request, response) => void handle(request, response));
	await new Promise((done) => server.listen(0, "127.0.0.1", done));
	t.after(() => (server.closeAllConnections(), server.close()));
	const { port } = server.address();
	// It leaves before the server listens, and after; with half of what it sends, and with all of it.
	for (const what of ["message", "file"])
		for (const [wait, sent] of [[150, "ab"], [0, "ab"], [150, "abcd"]]) {
			const line = net.connect(port, "127.0.0.1");
			line.on("error", () => {});
			line.write(`POST /media/${what}/${wait} HTTP/1.1\r\nhost: 127.0.0.1\r\ncontent-length: 4\r\n\r\n${sent}`);
			await until(() => requests.now().length, "the request");
			await sleep(30);
			line.destroy();
			await until(() => !requests.now().length, `the end of a ${what} that was left`);
		}
	assert.equal(ended.length, 6);
	assert.ok(ended.every((one) => /left|aborted/.test(one)), ended.join("; "));
	// And what comes whole is taken as before.
	for (const what of ["message", "file"]) assert.equal(await (await fetch(`http://127.0.0.1:${port}/media/${what}/20`, { method: "POST", body: "abcd" })).text(), "whole");
	assert.equal(readFileSync(join(folder, "file-7"), "utf8"), "abcd");
	assert.ok(!existsSync(join(folder, "message-6")));
});
