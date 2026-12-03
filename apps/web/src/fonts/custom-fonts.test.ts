import { afterEach, beforeEach, expect, test } from "bun:test";
import { forgetCustomFonts, loadCustomFamilies, loadCustomFontList } from "./custom-fonts";
import { clearFontAtlasCache, forgetLoadedFonts, loadFonts, subscribeFontLoads } from "./google-fonts";
import type { CustomFont } from "./custom-font-types";

class FakeLink extends EventTarget {
	rel = "";
	href = "";
	remove() {}
}

class FakeFontFace {
	status = "unloaded";
	constructor(public family: string, public source: string, public descriptors: { weight: string; style: string }) {
		faces.push(this);
	}
	async load() {
		this.status = "loaded";
		return this;
	}
}

let links: FakeLink[] = [];
let faces: FakeFontFace[] = [];
let added: Set<FakeFontFace>;
let listed: CustomFont[] = [];
let listRequests = 0;
const saved = ["document", "FontFace", "fetch"].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
const define = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });

beforeEach(() => {
	links = [];
	faces = [];
	added = new Set();
	listRequests = 0;
	listed = [
		{ family: "Garis", weight: 400, style: "normal", file: "Garis.ttf", version: 1 },
		{ family: "Garis", weight: 700, style: "italic", file: "Garis-BoldItalic.ttf", version: 1 },
	];
	define("document", {
		createElement: () => {
			const link = new FakeLink();
			links.push(link);
			return link;
		},
		head: { appendChild: () => {} },
		fonts: { load: async () => [], add: (face: FakeFontFace) => added.add(face), delete: (face: FakeFontFace) => added.delete(face) },
	});
	define("FontFace", FakeFontFace);
	define("fetch", async (url: string) => {
		if (String(url).startsWith("/api/agent/fonts")) {
			listRequests++;
			return Response.json(listed);
		}
		return new Response("", { status: 404 });
	});
	forgetCustomFonts();
	clearFontAtlasCache();
	forgetLoadedFonts();
});

afterEach(() => {
	forgetCustomFonts();
	clearFontAtlasCache();
	forgetLoadedFonts();
	for (const [name, descriptor] of saved) {
		if (descriptor) Object.defineProperty(globalThis, name, descriptor);
		else Reflect.deleteProperty(globalThis, name);
	}
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test("text in a workspace font loads that font's files and never asks Google Fonts for it", async () => {
	let redraws = 0;
	const unsubscribe = subscribeFontLoads(() => redraws++);
	const loading = loadFonts({ families: ["garis", "Bangers", "Arial"] });
	await settle();
	await settle();
	// Only the web font is requested from Google; the system font needs nothing.
	expect(links.map((link) => link.href)).toEqual([expect.stringContaining("family=Bangers")]);
	links[0].dispatchEvent(new Event("load"));
	await loading;
	expect(faces.map((face) => [face.family, face.source, face.descriptors.weight, face.descriptors.style, face.status])).toEqual([
		['"Garis"', 'url("/api/agent/fonts/Garis.ttf?v=1")', "400", "normal", "loaded"],
		['"Garis"', 'url("/api/agent/fonts/Garis-BoldItalic.ttf?v=1")', "700", "italic", "loaded"],
	]);
	expect(added.size).toBe(2);
	expect(redraws).toBeGreaterThan(0);
	// The list is asked for once; loading again sends nothing.
	await loadFonts({ families: ["Garis"] });
	expect(listRequests).toBe(1);
	unsubscribe();
});

test("a replaced or removed file swaps or drops its face when the list is fetched again", async () => {
	await loadCustomFontList();
	expect(added.size).toBe(2);
	listed = [{ family: "Garis", weight: 400, style: "normal", file: "Garis.ttf", version: 2 }];
	await loadCustomFontList({ refresh: true });
	expect([...added].map((face) => face.source)).toEqual(['url("/api/agent/fonts/Garis.ttf?v=2")']);
	const { custom } = await loadCustomFamilies(["Garis", "Other"]);
	expect([...custom]).toEqual(["garis"]);
});

test("without the fonts list (an older server), fonts load as before and the list is asked again later", async () => {
	define("fetch", async (url: string) => {
		if (String(url).startsWith("/api/agent/fonts")) {
			listRequests++;
			throw new Error("offline");
		}
		return new Response("", { status: 404 });
	});
	const loading = loadFonts({ families: ["Bangers"] });
	await settle();
	await settle();
	expect(links).toHaveLength(1);
	links[0].dispatchEvent(new Event("load"));
	await loading;
	await loadCustomFontList();
	expect(listRequests).toBe(2);
});
