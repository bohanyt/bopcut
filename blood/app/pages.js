// The pages of the editor, for a browser on this computer:
//
//   /                    the projects (home.html)
//   /web/?shared=ID      a project, as the page itself names it
//   /web/                a new project: its address is the answer. The page's own "new" opens this, with
//                        `?lang=id` for its name in Indonesian; without it the browser's language counts.
//                        `&shape=tall` (wide, square) is its frame, `&mode=editing` (creating) what it is for
//   /web/…, /node_modules/…   the files of the page, and the packages it asks for by name
//   /app.webmanifest     what the browser needs to open the editor in a window of its own
//   /server/seat.js      the two parts of the server that run in the page too

import { existsSync } from "node:fs";
import { readFile, realpath, stat } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { notLocal } from "../server/agent-http.js";
import { foreign } from "../server/http.js";
import { hasBrief } from "../server/brief-http.js";
import { refuse } from "../server/media-http.js";
import { scriptOf } from "../server/script-http.js";

const HOME = fileURLToPath(new URL("./home.html", import.meta.url));
const TYPES = {
	".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".wgsl": "text/plain; charset=utf-8",
	".wasm": "application/wasm", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".gz": "application/gzip", ".ico": "image/x-icon", ".woff2": "font/woff2",
};
const HEADERS = {
	"cache-control": "no-cache",
	"x-content-type-options": "nosniff",
	"x-frame-options": "DENY",
	"referrer-policy": "same-origin",
	"cross-origin-resource-policy": "same-origin",
	// The page reads this: with a server the browser keeps no projects of its own (web/alone).
	"server-timing": "editor",
	// A module with several threads needs a page that shares nothing with other sites.
	"cross-origin-opener-policy": "same-origin",
	"cross-origin-embedder-policy": "require-corp",
};
/** The same address as a tab has, so the same projects and settings. */
const MANIFEST = JSON.stringify({
	id: "/",
	name: "bopcut",
	short_name: "bopcut",
	start_url: "/",
	scope: "/",
	display: "standalone",
	background_color: "#16181c",
	theme_color: "#16181c",
	icons: [{ src: "/web/icon.webp", sizes: "256x256", type: "image/webp", purpose: "any" }],
});
const SHARED = new Set(["/server/seat.js", "/server/link.js"]);

/**
 * `program` is the folder with `web/` and `server/`, `packages` the one with what the page asks for by name. `offers`:
 * the editor looks for newer versions of itself, so a page asks for them (web/updates.js). `hears`: it wants to know what goes
 * on in a page (updates-http.js).
 */
export function pagesHandler(agents, { program, packages, offers = false, hears = false }) {
	const { rooms } = agents;
	const headers = { ...HEADERS, "server-timing": ["editor", ...(hears ? ["going"] : []), ...(offers ? ["updates"] : [])].join(", ") };
	const homes = { web: join(program, "web"), server: join(program, "server"), node_modules: packages };
	/** The new projects nobody has changed or written a script or a brief in yet, by what was asked for: who presses "new" twice gets the same one. */
	const fresh = new Map();
	let making = Promise.resolve();

	async function freshProject({ lang, shape, mode }) {
		const wanted = `${lang} ${shape} ${mode}`;
		const there = fresh.get(wanted);
		if (there && (await rooms.list()).includes(there)) {
			const room = await rooms.open(there);
			if (!room.listeners.size && !room.delivered && !scriptOf(agents, there) && !hasBrief(agents, there)) return there;
		}
		const id = await agents.begin({ ...(lang === "id" && { name: "Tanpa judul", auto: true }), ...(shape && { shape }), ...(mode && { mode }) });
		fresh.set(wanted, id);
		return id;
	}

	/** Where the file of an address is, or null. Nothing outside the three folders is ever read. */
	async function fileOf(pathname) {
		const [, top, inside] = /^\/(web|server|node_modules)\/(.+)$/.exec(pathname) ?? [];
		if (!top || inside.includes("\0") || (top === "server" && !SHARED.has(pathname)) || !TYPES[extname(inside)]) return null;
		const [home, path] = await Promise.all([realpath(homes[top]), realpath(resolve(homes[top], inside))]).catch(() => []);
		return path?.startsWith(home + sep) ? path : null;
	}

	return async function handle(request, response) {
		const { pathname: raw, searchParams } = new URL(request.url, "http://server");
		if (raw !== "/" && raw !== "/app.webmanifest" && !/^\/(web|node_modules|server)\//.test(raw)) return false;
		try {
			const pathname = decodeURIComponent(raw);
			if (notLocal(request)) return refuse(response, 403, "call", "Only this computer may open the editor."), true;
			if (request.method !== "GET" && request.method !== "HEAD") return refuse(response, 405, "call", "Send GET.", { allow: "GET, HEAD" }), true;
			if (pathname === "/web/" && !searchParams.has("shared") && !searchParams.has("project")) {
				// Another site must not be able to fill the folder with projects.
				if (foreign(request)) return refuse(response, 403, "call", "Only this editor's own pages may ask for this."), true;
				const one = (key, ...all) => all.find((known) => known === searchParams.get(key));
				const make = () => freshProject({
					lang: searchParams.get("lang") ?? (/^id\b/i.test(request.headers["accept-language"] ?? "") ? "id" : "en"),
					shape: one("shape", "tall", "wide", "square"), mode: one("mode", "editing", "creating"),
				});
				making = making.then(make, make);
				const id = await making;
				response.writeHead(303, { ...headers, "cache-control": "no-store", location: `/web/?shared=${encodeURIComponent(id)}` });
				response.end();
				return true;
			}
			if (pathname === "/app.webmanifest") {
				response.writeHead(200, { ...headers, "content-type": "application/manifest+json" });
				response.end(request.method === "HEAD" ? undefined : MANIFEST);
				return true;
			}
			const path = pathname === "/" ? HOME : await fileOf(pathname === "/web/" ? "/web/index.html" : pathname);
			if (!path || !existsSync(path)) return refuse(response, 404, "gone", "There is nothing at this address."), true;
			const { size, mtimeMs } = await stat(path);
			const etag = `"${size.toString(36)}-${Math.round(mtimeMs).toString(36)}"`;
			if (request.headers["if-none-match"] === etag) {
				response.writeHead(304, { ...headers, etag });
				response.end();
				return true;
			}
			const bytes = await readFile(path);
			response.writeHead(200, { ...headers, etag, "content-type": TYPES[extname(path)], "content-length": bytes.length });
			response.end(request.method === "HEAD" ? undefined : bytes);
		} catch (error) {
			if (response.headersSent) response.destroy();
			else if (error instanceof URIError) refuse(response, 400, "call", "The address can't be read.");
			else refuse(response, 503, "trouble", `This did not work: ${error?.message ?? error}`);
		}
		return true;
	};
}
