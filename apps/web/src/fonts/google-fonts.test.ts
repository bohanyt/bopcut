import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import * as customFonts from "./custom-fonts";
import { clearFontAtlasCache, forgetLoadedFonts, loadFontAtlas, unavailableFonts } from "./google-fonts";

const originals = {
	fetch: Object.getOwnPropertyDescriptor(globalThis, "fetch"),
	Image: Object.getOwnPropertyDescriptor(globalThis, "Image"),
};
let requests = 0;
let images = 0;
let respond: () => Response | Promise<Response>;

beforeEach(() => {
	requests = 0;
	images = 0;
	clearFontAtlasCache();
	forgetLoadedFonts();
	const replacements = { fetch: async () => { requests++; return respond(); }, Image: class {
		src = "";
		constructor() { images++; }
	} };
	for (const [key, value] of Object.entries(replacements)) {
		Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
	}
});

afterEach(() => {
	clearFontAtlasCache();
	forgetLoadedFonts();
	for (const [key, descriptor] of Object.entries(originals)) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else Reflect.deleteProperty(globalThis, key);
	}
});

const atlas = () => Response.json({ fonts: { Roboto: { x: 0, y: 0, w: 100, ch: 0, s: [] } } });

test("an answer that is no atlas is asked for again", async () => {
	respond = () => Response.json({ error: "not here" });
	expect(await loadFontAtlas()).toBeNull();
	respond = atlas;
	expect((await loadFontAtlas())?.fonts).toHaveProperty("Roboto");
	expect(requests).toBe(2);
});

test("concurrent and later requests share one font atlas download", async () => {
	respond = atlas;
	const [first, second] = await Promise.all([loadFontAtlas(), loadFontAtlas()]);
	expect(first).not.toBeNull();
	expect(second).toBe(first);
	expect(await loadFontAtlas()).toBe(first);
	expect(requests).toBe(1);
});

test("loading the font atlas (any web font in a project) fetches none of the picker's sprite sheets", async () => {
	respond = () => Response.json({ fonts: Object.fromEntries(
		Array.from({ length: 30 }, (_, index) => [`Font ${index}`, { x: 0, y: 0, w: 100, ch: index % 15, s: ["400"] }]),
	) });
	expect(await loadFontAtlas()).not.toBeNull();
	expect(images).toBe(0);
});

test.each(["status", "network"] as const)("a font atlas request that failed (%s) can be retried", async (failure) => {
	respond = () => failure === "status" ? new Response(null, { status: 500 }) : Promise.reject(new Error("offline"));
	expect(await loadFontAtlas()).toBeNull();
	respond = atlas;
	expect(await loadFontAtlas()).not.toBeNull();
	expect(requests).toBe(2);
});

test("a font text cannot be drawn in is one that neither the computer, bopcut nor the workspace has", async () => {
	const own = spyOn(customFonts, "loadCustomFontList").mockResolvedValue([{ family: "House Sans" } as never]);
	respond = atlas;
	expect(await unavailableFonts(["Arial", "arial"])).toEqual([]);
	expect(requests).toBe(0);
	expect(await unavailableFonts(["Arial", "roboto", "House Sans", "Nowhere Serif"])).toEqual(["Nowhere Serif"]);
	// Without the list nothing is known of any.
	clearFontAtlasCache();
	respond = () => new Response(null, { status: 500 });
	expect(await unavailableFonts(["Nowhere Serif"])).toEqual([]);
	own.mockRestore();
});
