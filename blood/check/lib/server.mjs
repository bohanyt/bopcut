import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const TYPES = {
	".css": "text/css",
	".html": "text/html",
	".js": "text/javascript",
	".wasm": "application/wasm",
	".wgsl": "text/plain",
};

/** Serves a folder to this computer only. */
export async function serve(folder, port) {
	const root = path.resolve(folder);
	const server = http.createServer((request, response) => {
		const { pathname } = new URL(request.url, "http://localhost");
		const wanted =
			pathname === "/" ? "index.html" : decodeURIComponent(pathname);
		const file = path.join(root, wanted);
		const inside = file.startsWith(root + path.sep);
		if (!inside || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
			response.writeHead(404).end();
			return;
		}
		const type = TYPES[path.extname(file)] ?? "application/octet-stream";
		response.writeHead(200, { "content-type": type });
		fs.createReadStream(file).pipe(response);
	});
	await new Promise((done, fail) => {
		server.once("error", fail).listen(port, "127.0.0.1", done);
	});
	return {
		address: `http://127.0.0.1:${port}/`,
		close: () => server.close(),
	};
}
