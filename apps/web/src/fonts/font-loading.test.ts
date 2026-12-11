import { afterEach, beforeEach, expect, test } from "bun:test";
import { EditorCore } from "@/core";
import { fixture, getHost, text } from "@/timeline/__tests__/compound-fixtures";
import { clearFontAtlasCache, forgetLoadedFonts, fontFaces, loadFontsChecked, loadFullFont, subscribeFontLoads } from "./google-fonts";

class FakeLink extends EventTarget {
	rel = "";
	href = "";
	removed = false;
	remove() {
		this.removed = true;
	}
}
let links: FakeLink[] = [];
const original = Object.getOwnPropertyDescriptor(globalThis, "document");

beforeEach(() => {
	links = [];
	clearFontAtlasCache();
	forgetLoadedFonts();
	const document = {
		createElement: () => {
			const link = new FakeLink();
			links.push(link);
			return link;
		},
		head: { appendChild: () => {} },
		fonts: { load: async () => [] },
	};
	Object.defineProperty(globalThis, "document", { value: document, configurable: true, writable: true });
});

afterEach(() => {
	EditorCore.reset();
	clearFontAtlasCache();
	forgetLoadedFonts();
	if (original) Object.defineProperty(globalThis, "document", original);
	else Reflect.deleteProperty(globalThis, "document");
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test("concurrent loads share one request, and a failed one is retried", async () => {
	let loaded = 0;
	const unsubscribe = subscribeFontLoads(() => loaded++);
	const first = loadFullFont({ family: "Bangers" });
	const second = loadFullFont({ family: "Bangers" });
	await settle();
	expect(links).toHaveLength(1);
	links[0].dispatchEvent(new Event("error"));
	await Promise.all([first, second]);
	expect(links[0].removed).toBe(true);
	expect(loaded).toBe(0);

	const retry = loadFullFont({ family: "Bangers" });
	await settle();
	expect(links).toHaveLength(2);
	links[1].dispatchEvent(new Event("load"));
	await retry;
	expect(loaded).toBe(1);
	await loadFullFont({ family: "Bangers" });
	expect(links).toHaveLength(2);
	unsubscribe();
});

test("text added while the project is open loads its font", async () => {
	const editor = EditorCore.getInstance();
	const scenes = fixture();
	const host = getHost(scenes);
	const title = text("title", 0, 2);
	host.tracks.overlay = [{ id: "titles", name: "Titles", type: "text", hidden: false, elements: [{
		...title, params: { ...title.params, fontFamily: "Bangers" },
	}] }];
	const date = new Date(0);
	editor.project.setActiveProject({ project: {
		metadata: { id: "p", name: "Project", duration: 0, createdAt: date, updatedAt: date },
		currentSceneId: host.id, scenes, version: 1,
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000000" } },
	} as never });
	editor.scenes.setScenes({ scenes, activeSceneId: host.id });
	await settle();
	// Only the face the text is drawn in: a regular title downloads no bold (#1473).
	expect(links.map(({ href }) => href)).toEqual([expect.stringContaining("family=Bangers:wght@400&")]);
	links[0].dispatchEvent(new Event("load"));
	await settle();

	// A later edit with the same font sends nothing new.
	editor.scenes.setScenes({ scenes: [...scenes], activeSceneId: host.id });
	await settle();
	expect(links).toHaveLength(1);

	// Made bold: that face comes in then, and only it.
	const bold = structuredClone(scenes);
	const boldTitle = getHost(bold).tracks.overlay[0].elements[0] as typeof title;
	boldTitle.params = { ...boldTitle.params, fontWeight: "bold" };
	editor.scenes.setScenes({ scenes: bold, activeSceneId: host.id });
	await settle();
	expect(links.slice(1).map(({ href }) => href)).toEqual([expect.stringContaining("family=Bangers:wght@700&")]);
});

test("a check is true only once every face asked for is in, and faces of one family go in one request (#1473)", async () => {
	const checking = loadFontsChecked({ fonts: [
		{ family: "Roboto", bold: true, italic: false },
		{ family: "Roboto", bold: false, italic: false },
		{ family: "Arial", bold: false, italic: false },
	] });
	await settle();
	expect(links.map(({ href }) => href)).toEqual([expect.stringContaining("family=Roboto:wght@400;700&")]);
	links[0].dispatchEvent(new Event("load"));
	expect(await checking).toBe(true);
	// The regular face is in; an italic one is not yet, and a failed request leaves it out.
	const italic = loadFontsChecked({ fonts: [{ family: "Roboto", bold: false, italic: true }, { family: "Roboto", bold: false, italic: false }] });
	await settle();
	expect(links).toHaveLength(2);
	links[1].dispatchEvent(new Event("error"));
	expect(await italic).toBe(false);
	expect(links[1].href).toContain("family=Roboto:wght@400&");
	// A family by name asks for its regular and bold with their italics: only the ones not in yet.
	const named = loadFontsChecked({ families: ["roboto"] });
	await settle();
	expect(links).toHaveLength(3);
	links[2].dispatchEvent(new Event("load"));
	expect(await named).toBe(true);
	expect(await loadFontsChecked({ fonts: [{ family: "Roboto", bold: true, italic: true }] })).toBe(true);
	expect(links).toHaveLength(3);
});

test("only faces the family has are requested", () => {
	const atlas = { fonts: {
		Bangers: { x: 0, y: 0, w: 1, ch: 0, s: ["400"] },
		ABeeZee: { x: 0, y: 0, w: 1, ch: 0, s: ["400", "400i"] },
		Roboto: { x: 0, y: 0, w: 1, ch: 0, s: ["100", "400", "700", "400i", "700i"] },
		Thin: { x: 0, y: 0, w: 1, ch: 0, s: ["100", "100i"] },
		Plain: { x: 0, y: 0, w: 1, ch: 0, s: ["100", "400", "700"] },
	} };
	const all = [700, 400].flatMap((weight) => [{ weight, italic: true }, { weight, italic: false }]);
	const faces = (family: string, wanted = all) => fontFaces({ family, faces: wanted, atlas })
		.map(({ weight, italic }) => `${weight}${italic ? "i" : ""}`);
	expect(faces("Bangers")).toEqual(["400"]);
	expect(faces("ABeeZee")).toEqual(["400", "400i"]);
	// In the order the CSS API wants, whatever order they were asked in.
	expect(faces("Roboto")).toEqual(["400", "700", "400i", "700i"]);
	expect(faces("Thin")).toEqual(["100"]);
	expect(faces("Unknown")).toEqual(["400", "700"]);
	// An italic the family lacks is asked for upright, in its weight.
	expect(faces("Bangers", [{ weight: 400, italic: true }])).toEqual(["400"]);
	expect(faces("Plain", [{ weight: 700, italic: true }])).toEqual(["700"]);
	expect(faces("Unknown", [{ weight: 700, italic: true }])).toEqual(["700"]);
	expect(faces("Roboto", [{ weight: 700, italic: true }])).toEqual(["700i"]);
});

test("a one-weight font is requested without the weight it lacks", async () => {
	const atlas = { fonts: { Bangers: { x: 0, y: 0, w: 1, ch: 0, s: ["400"] } } };
	const fetch = Object.getOwnPropertyDescriptor(globalThis, "fetch");
	Object.defineProperty(globalThis, "fetch", { value: async () => Response.json(atlas), configurable: true, writable: true });
	Object.defineProperty(globalThis, "Image", { value: class { src = ""; }, configurable: true, writable: true });
	try {
		const loading = loadFullFont({ family: "Bangers" });
		await settle();
		expect(links[0].href).toContain("family=Bangers:wght@400&");
		links[0].dispatchEvent(new Event("load"));
		await loading;
	} finally {
		if (fetch) Object.defineProperty(globalThis, "fetch", fetch);
		Reflect.deleteProperty(globalThis, "Image");
	}
});

test("one request per family whatever its casing, and an atlas retry keeps loaded fonts", async () => {
	const first = loadFullFont({ family: "Roboto" });
	const second = loadFullFont({ family: "roboto" });
	await settle();
	expect(links).toHaveLength(1);
	links[0].dispatchEvent(new Event("load"));
	await Promise.all([first, second]);

	clearFontAtlasCache();
	await loadFullFont({ family: "Roboto" });
	await settle();
	expect(links).toHaveLength(1);
});
