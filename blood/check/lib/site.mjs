// A plain host of files, as Cloudflare Pages is one: it knows the files of a folder and the rules in its `_headers`, and
// nothing of the editor. For the checks of what app/pack-web.mjs makes.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const TYPES = { css: "text/css; charset=utf-8", gz: "application/gzip", html: "text/html; charset=utf-8", js: "application/javascript", mjs: "application/javascript", txt: "text/plain; charset=utf-8", wasm: "application/wasm", webmanifest: "application/manifest+json", webp: "image/webp", woff2: "font/woff2" };
/** What the host sends by itself. */
const OWN = { "access-control-allow-origin": "*", "cache-control": "public, max-age=0, must-revalidate", "referrer-policy": "strict-origin-when-cross-origin", "x-content-type-options": "nosniff" };

/** The rules of a `_headers` file: `[{ matches(pathname), sets: [[name, value]], drops: [name] }]`. */
export function rulesIn(text) {
	const rules = [];
	for (const line of text.split("\n")) {
		if (!line.trim() || line.trim().startsWith("#")) continue;
		if (line.length > 2000) throw Error("_headers: a line has more than 2,000 letters");
		if (!/^\s/.test(line)) {
			const parts = line.trim().split("*");
			if (parts.length > 2) throw Error(`_headers: more than one * in ${line}`);
			const [before, after] = parts;
			rules.push({ matches: (at) => (after === undefined ? at === before : at.length >= before.length + after.length && at.startsWith(before) && at.endsWith(after)), sets: [], drops: [] });
			continue;
		}
		const [, drop] = /^\s+!\s+(\S+)\s*$/.exec(line) ?? [];
		const [, name, value] = /^\s+([\w-]+):\s*(.+?)\s*$/.exec(line) ?? [];
		if (drop) rules.at(-1).drops.push(drop.toLowerCase());
		else if (name) rules.at(-1).sets.push([name.toLowerCase(), value]);
		else throw Error(`_headers: ${line}`);
	}
	if (rules.length > 100) throw Error("_headers: more than 100 rules");
	return rules;
}

/** The headers of an address: a rule takes away first, and what is set twice is joined. */
export function headersFor(rules, pathname) {
	const headers = { ...OWN };
	const isSet = new Set();
	for (const { matches, sets, drops } of rules) {
		if (!matches(pathname)) continue;
		for (const name of drops) {
			delete headers[name];
			isSet.delete(name);
		}
		for (const [name, value] of sets) {
			headers[name] = isSet.has(name) ? `${headers[name]}, ${value}` : value;
			isSet.add(name);
		}
	}
	return headers;
}

/** Serves the folder. `asked` gets `{ status, method, pathname, bytes }` of every request. */
export async function serveSite(folder, port, asked = () => {}) {
	const root = path.resolve(folder);
	const rules = rulesIn(fs.readFileSync(path.join(root, "_headers"), "utf8"));
	const fileAt = (pathname) => {
		const file = path.join(root, pathname);
		return file.startsWith(root + path.sep) && pathname !== "/_headers" && fs.existsSync(file) && fs.statSync(file).isFile() ? file : null;
	};
	const server = http.createServer((request, response) => {
		const { pathname, search } = new URL(request.url, "http://localhost");
		const answer = (status, headers = {}, file = null) => {
			asked({ status, method: request.method, pathname, bytes: file ? fs.statSync(file).size : 0 });
			response.writeHead(status, { ...headersFor(rules, pathname), ...headers });
			if (file && request.method !== "HEAD") fs.createReadStream(file).pipe(response);
			else response.end();
		};
		if (request.method !== "GET" && request.method !== "HEAD") return answer(405);
		const wanted = decodeURIComponent(pathname);
		// It leaves "index.html" and ".html" out of addresses, and adds the "/" of a folder.
		if (/\/index\.html$|\.html$/.test(wanted) && fileAt(wanted)) return answer(308, { location: wanted.replace(/index\.html$|\.html$/, "") + search });
		if (!wanted.endsWith("/") && fileAt(`${wanted}/index.html`)) return answer(308, { location: `${wanted}/${search}` });
		const file = wanted.endsWith("/") ? fileAt(`${wanted}index.html`) : (fileAt(wanted) ?? fileAt(`${wanted}.html`));
		if (file) return answer(200, { "content-type": TYPES[file.split(".").at(-1)] ?? "application/octet-stream" }, file);
		// The nearest 404.html on the way up; without one every address answers the first page.
		for (let at = path.posix.dirname(wanted); ; at = path.posix.dirname(at)) {
			const missing = fileAt(path.posix.join(at, "404.html"));
			if (missing) return answer(404, { "content-type": TYPES.html }, missing);
			if (at === "/") break;
		}
		const first = fileAt("/index.html");
		answer(first ? 200 : 404, { "content-type": TYPES.html }, first);
	});
	await new Promise((done, fail) => server.once("error", fail).listen(port, "127.0.0.1", done));
	return {
		address: `http://127.0.0.1:${port}/`,
		close: () => {
			server.close();
			server.closeAllConnections();
		},
	};
}
