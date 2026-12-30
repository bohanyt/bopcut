// Where the releases of update-make.mjs lie during a check: on this computer, and nowhere else.
import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import { join } from "node:path";

const PORT = 4861;
export const ADDRESS = `http://127.0.0.1:${PORT}`;

/** Serves `releases/NAME`, the one of `site.now`. `site.asked` is what was asked for. */
export async function openSite(releases) {
	const site = { now: "", asked: [] };
	const server = http.createServer((request, response) => {
		site.asked.push(request.url);
		const path = join(releases, site.now, request.url.slice(1));
		if (!site.now || !/^\/[\w.]+$/.test(request.url) || !existsSync(path)) response.writeHead(404).end();
		else response.end(readFileSync(path));
	});
	await new Promise((done, fail) => server.on("error", fail).listen(PORT, "127.0.0.1", done));
	site.close = () => (server.closeAllConnections(), new Promise((done) => server.close(done)));
	return site;
}
