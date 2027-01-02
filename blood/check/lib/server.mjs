import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const TYPES = {
	".css": "text/css",
	".html": "text/html",
	".js": "text/javascript",
	".mjs": "text/javascript",
	".wasm": "application/wasm",
	".wgsl": "text/plain",
};

const ALONE = { "cross-origin-opener-policy": "same-origin", "cross-origin-embedder-policy": "require-corp", "cross-origin-resource-policy": "same-origin" };

/**
 * Serves a folder to this computer only. `steps(request, response)` gets every request first and
 * answers whether it was one for it: the steps of the server's projects (lib/steps.mjs).
 * `upgrade(request, socket)` gets who asks for a socket.
 */
export async function serve(folder, port, steps = null, upgrade = null) {
	const root = path.resolve(folder);
	const server = http.createServer(async (request, response) => {
		if (steps && (await steps(request, response))) return;
		const { pathname } = new URL(request.url, "http://localhost");
		const wanted = decodeURIComponent(
			pathname.endsWith("/") ? `${pathname}index.html` : pathname,
		);
		const file = path.join(root, wanted);
		const inside = file.startsWith(root + path.sep);
		if (!inside || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
			response.writeHead(404).end();
			return;
		}
		const type = TYPES[path.extname(file)] ?? "application/octet-stream";
		// As the real server (app/pages.js): its page may share memory, and it says that it is there.
		response.writeHead(200, { "content-type": type, ...ALONE, ...(steps && { "server-timing": "editor" }) });
		fs.createReadStream(file).pipe(response);
	});
	if (upgrade) server.on("upgrade", upgrade);
	await new Promise((done, fail) => {
		server.once("error", fail).listen(port, "127.0.0.1", done);
	});
	return {
		address: `http://127.0.0.1:${port}/`,
		close: () => {
			server.close();
			server.closeAllConnections();
		},
	};
}
