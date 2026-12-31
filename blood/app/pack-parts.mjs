// What both packers share: which files of a folder are loaded, and the packages the page asks for by name, with only
// the files it reaches. pack.mjs makes the folder that a person starts, pack-web.mjs the one for a website.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, extname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

export const blood = join(dirname(fileURLToPath(import.meta.url)), "..");

export const put = (from, to) => {
	mkdirSync(dirname(to), { recursive: true });
	copyFileSync(from, to);
};

/** What the browser and the server load. The rest of a folder is for who works on it. */
const LOADED = new Set([".js", ".css", ".html", ".wgsl", ".wasm", ".ps1", ".ico", ".woff2", ".gz", ".webp"]);
export const isLoaded = (path) => statSync(path).isDirectory() ? !["tests", "node_modules", "vendor"].includes(basename(path)) : LOADED.has(extname(path)) || basename(path) === "LICENSE" || (extname(path) === ".txt" && basename(dirname(path)) === "fonts");

const FROM = /(?:\bfrom\s*|\bimport\s*\(?\s*)["']([^"']+)["']/g;
/** A file with all of a package in one is one request instead of many. */
const WHOLE = { mediabunny: "dist/bundles/mediabunny.mjs" };
/** What a package fetches from beside its script. */
const BESIDE = { "@lottiefiles/dotlottie-web": ["dist/dotlottie-player.wasm"], three: ["draco/README.md", "basis/README.md", "draco/gltf/draco_wasm_wrapper.js", "draco/gltf/draco_decoder.wasm", "basis/basis_transcoder.js", "basis/basis_transcoder.wasm"].map((name) => `examples/jsm/libs/${name}`) };
/** The package that a name asks for: `three` of `three/addons/x.js`, `@who/what` of `@who/what/x.js`. */
const packOf = (name) => name.split("/").slice(0, name.startsWith("@") ? 2 : 1).join("/");

/**
 * Copies the packages that the scripts in the folder `web` ask for by name out of `packages` into `to`. Answers
 * `{ imports, used }`: where each name leads, inside of `to`, and `{ pack, version, licence }` of each package.
 */
export function takePackages({ web, packages, to }) {
	/** The packages the page's folders pin. */
	const pinned = new Set();
	for (const { name } of readdirSync(join(blood, "web"), { withFileTypes: true }).filter((one) => one.isDirectory())) {
		const about = join(blood, "web", name, "package.json");
		if (existsSync(about)) for (const pack of Object.keys(JSON.parse(readFileSync(about, "utf8")).dependencies ?? {})) pinned.add(pack);
	}
	const wanted = new Set();
	const look = (folder) => {
		for (const one of readdirSync(folder, { withFileTypes: true })) {
			const path = join(folder, one.name);
			if (one.isDirectory()) look(path);
			else if (one.name.endsWith(".js")) for (const [, name] of readFileSync(path, "utf8").matchAll(FROM)) if (pinned.has(packOf(name))) wanted.add(name);
		}
	};
	look(web);
	const reach = (file) => {
		const there = join(to, relative(packages, file));
		if (existsSync(there)) return;
		put(file, there);
		for (const [, name] of readFileSync(file, "utf8").matchAll(FROM)) if (name.startsWith(".") && existsSync(join(dirname(file), name))) reach(join(dirname(file), name));
	};
	const imports = {};
	const used = new Map();
	for (const name of [...wanted].sort()) {
		const pack = packOf(name);
		const about = JSON.parse(readFileSync(join(packages, pack, "package.json"), "utf8"));
		const inside = `.${name.slice(pack.length)}`;
		const entry = (inside === "." && WHOLE[pack]) || (entryOf(about.exports, inside) ?? (inside === "." ? (about.module ?? about.main) : inside));
		const file = join(packages, pack, entry);
		if (!existsSync(file)) throw Error(`The page asks for "${name}", and there is no ${entry} in ${pack}`);
		imports[name] = relative(packages, file).replaceAll("\\", "/");
		reach(file);
		for (const one of BESIDE[pack] ?? []) put(join(packages, pack, one), join(to, pack, one));
		const licence = ["LICENSE", "LICENSE.md"].map((name) => join(packages, pack, name)).find((path) => existsSync(path));
		if (!licence) throw Error(`${pack} has no licence with it`);
		used.set(pack, { pack, version: about.version, licence });
	}
	return { imports, used: [...used.values()] };
}

/** The file a package names for `inside`, for a browser. */
function entryOf(exports, inside) {
	const pick = (value) => (typeof value === "string" ? value : value && typeof value === "object" ? (pick(value.browser) ?? pick(value.import) ?? pick(value.default)) : undefined);
	if (!exports) return undefined;
	if (inside === "." && !Object.keys(exports).some((key) => key.startsWith("."))) return pick(exports);
	if (exports[inside]) return pick(exports[inside]);
	for (const [key, value] of Object.entries(exports)) {
		const [before, after] = key.split("*");
		if (after !== undefined && inside.startsWith(before) && inside.endsWith(after)) return pick(value)?.replace("*", inside.slice(before.length, inside.length - after.length));
	}
	return undefined;
}

/** The page with this map for its packages. Its own names are for a folder that only its checks fill. A page can have one map. */
export function withImports(html, imports) {
	const without = html.replace(/<script type="importmap">[^<]*<\/script>\s*/, "");
	if (without.includes("importmap")) throw Error("web/index.html says its names for packages in a way that can't be taken out");
	const first = without.indexOf("<script");
	if (first < 0) throw Error("web/index.html has no script");
	return `${without.slice(0, first)}<script type="importmap">${JSON.stringify({ imports })}</script>\n${without.slice(first)}`;
}

/** The licences of what is in the page itself, `[name, file]`. */
export const NOTICES = [
	["LICENSE.txt", join(blood, "..", "LICENSE")],
	["NOTICES.md", join(blood, "NOTICES.md")],
	...["LICENSE", "UNICODE-LICENSE.txt", "THIRD-PARTY-NOTICES.md"].map((name) => [`blood-${name}`, join(blood, "pkg", name)]),
	["blood-ui-LICENSE", join(blood, "web", "ui", "LICENSE")],
];

/** Every file under a folder with its bytes, the largest first: `[path, bytes]`. */
export function filesIn(top) {
	const files = [];
	const count = (folder) => {
		for (const one of readdirSync(folder, { withFileTypes: true })) {
			const path = join(folder, one.name);
			if (one.isDirectory()) count(path);
			else files.push([relative(top, path).replaceAll("\\", "/"), statSync(path).size]);
		}
	};
	count(top);
	return files.sort((a, b) => b[1] - a[1]);
}

/** Says how large it all is, and its ten largest files. */
export function tellSize(files) {
	const mb = (bytes) => (bytes / 1e6).toFixed(2).padStart(7);
	console.log(`${mb(files.reduce((sum, [, size]) => sum + size, 0))} MB in ${files.length} files. The largest:`);
	for (const [name, size] of files.slice(0, 10)) console.log(`${mb(size)} MB  ${name}`);
}
