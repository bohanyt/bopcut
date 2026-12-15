import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { TextStylePreset } from "@/text/presets";
import { loadDefaultTextPreset, resetDefaultTextPreset } from "@/text/default-preset";
import { useCaptionChoicesStore } from "@/subtitles/caption-choices-store";
import { loadSubtitleFonts } from "@/subtitles/insert";
import { CaptionStyleTiles, captionStyleTiles, chosenCaptionPreset } from "./caption-style-tiles";

const loud: TextStylePreset = { name: "Loud", style: { fontSize: 12, color: "#ff2200", fontWeight: "bold" } };
const calm: TextStylePreset = { name: "Calm", style: { fontSize: 6, color: "#ddeeff" } };
const neat: TextStylePreset = { name: "Neat", style: { fontSize: 7, color: "#00ff88" } };

let dom: Window;
let root: Root;
let restoreGlobals: () => void;
let phone = false;

beforeEach(async () => {
	resetDefaultTextPreset();
	useCaptionChoicesStore.setState({ captionStyle: null });
	phone = false;
	dom = new Window();
	Object.defineProperty(dom, "matchMedia", {
		configurable: true,
		value: () => ({ get matches() { return phone; }, addEventListener: () => {}, removeEventListener: () => {} }),
	});
	const globals = {
		window: dom,
		document: dom.document,
		navigator: dom.navigator,
		localStorage: dom.localStorage,
		HTMLElement: dom.HTMLElement,
		IS_REACT_ACT_ENVIRONMENT: true,
	};
	const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
	restoreGlobals = () => {
		for (const [key, descriptor] of originals) {
			if (descriptor) Object.defineProperty(globalThis, key, descriptor);
			else Reflect.deleteProperty(globalThis, key);
		}
	};
	for (const [key, value] of Object.entries(globals)) {
		Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
	}
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as unknown as HTMLElement);
});

afterEach(async () => {
	await act(async () => root.unmount());
	await dom.close();
	restoreGlobals();
	resetDefaultTextPreset();
	useCaptionChoicesStore.setState({ captionStyle: null });
});

/** The workspace's default text preset, as the server answers it. */
async function setDefault(preset: TextStylePreset | null) {
	const read = spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ preset }));
	try {
		resetDefaultTextPreset();
		await loadDefaultTextPreset();
	} finally {
		read.mockRestore();
	}
}

const radios = () => [...dom.document.querySelectorAll("[role='radio']")] as unknown as HTMLButtonElement[];
const checked = () => radios().filter((radio) => radio.getAttribute("aria-checked") === "true").map((radio) => radio.getAttribute("aria-label"));
const press = (element: HTMLElement, key: string) =>
	act(async () => {
		element.dispatchEvent(new dom.KeyboardEvent("keydown", { key, bubbles: true }) as unknown as Event);
	});

test("the default preset comes first; the other saved presets follow (#1723)", () => {
	const plain = { plainLabel: "Default text", defaultMark: "(default)" };
	expect(captionStyleTiles({ presets: [loud, calm], defaultPreset: calm, ...plain }).map(({ key, label }) => [key, label]))
		.toEqual([[null, "Calm (default)"], ["Loud", "Loud"]]);
	// No default set: plain text first.
	expect(captionStyleTiles({ presets: [loud], defaultPreset: null, ...plain }).map(({ key, label, preset }) => [key, label, preset?.name]))
		.toEqual([[null, "Default text", undefined], ["Loud", "Loud", "Loud"]]);
});

test("Caption style tiles: a click or an arrow key chooses, kept for every project; one choice shows no tiles (#1723)", async () => {
	await setDefault(calm);
	await act(async () => root.render(<CaptionStyleTiles presets={[loud, calm, neat]} />));
	const group = dom.document.querySelector("[role='radiogroup']")!;
	expect(dom.document.getElementById(group.getAttribute("aria-labelledby")!)?.textContent).toBe("Caption style");
	expect(radios().map((radio) => radio.getAttribute("aria-label"))).toEqual(["Calm (default)", "Loud", "Neat"]);
	expect(checked()).toEqual(["Calm (default)"]);
	// One tab stop: the chosen tile.
	expect(radios().map((radio) => radio.tabIndex)).toEqual([0, -1, -1]);
	// Each tile in its own look; a desktop panel fits as many per row as it can.
	expect(radios()[1].querySelector("span")?.getAttribute("style")).toContain("color: #ff2200");
	expect((group as unknown as HTMLElement).className).not.toContain("grid-cols-2");

	await act(async () => radios()[1].click());
	expect(useCaptionChoicesStore.getState().captionStyle).toBe("Loud");
	expect(checked()).toEqual(["Loud"]);
	await press(radios()[1], "ArrowRight");
	expect(checked()).toEqual(["Neat"]);
	expect(dom.document.activeElement?.getAttribute("aria-label")).toBe("Neat");
	expect(radios().map((radio) => radio.tabIndex)).toEqual([-1, -1, 0]);
	// Past the last, back to the first: the default again.
	await press(radios()[2], "ArrowDown");
	expect(useCaptionChoicesStore.getState().captionStyle).toBeNull();
	// Before the first, the last.
	await press(radios()[0], "ArrowLeft");
	expect(checked()).toEqual(["Neat"]);
	await press(radios()[2], "Home");
	expect(checked()).toEqual(["Calm (default)"]);
	await press(radios()[0], "End");
	expect(checked()).toEqual(["Neat"]);

	// The chosen one deleted: the default is chosen again.
	await act(async () => root.render(<CaptionStyleTiles presets={[loud, calm]} />));
	expect(checked()).toEqual(["Calm (default)"]);
	// The default's preset deleted elsewhere: the first tile is plain text, as the captions would be.
	await act(async () => root.render(<CaptionStyleTiles presets={[loud, neat]} />));
	expect(radios().map((radio) => radio.getAttribute("aria-label"))).toEqual(["Default text", "Loud", "Neat"]);
	// Only the default: nothing to choose.
	await act(async () => root.render(<CaptionStyleTiles presets={[calm]} />));
	expect(radios()).toEqual([]);
});

test("the Captions panel reads the default as it opens, and makes and imports captions in the chosen style (#1723)", async () => {
	const source = (await Bun.file(new URL("./assets-view.tsx", import.meta.url)).text()).replace(/\r\n/g, "\n");
	expect(source).toContain("void refreshDefaultTextPreset();");
	expect(source).toContain("const preset = await loadSubtitleFonts(captionChunks, await chosenCaptionPreset(textPresets));");
	expect(source).toContain("const preset = await loadSubtitleFonts(captions, await chosenCaptionPreset(textPresets));");
	expect(source).toContain("<CaptionStyleTiles presets={textPresets} />");
});

test("on a phone the tiles sit two per row (#1723)", async () => {
	phone = true;
	await act(async () => root.render(<CaptionStyleTiles presets={[loud, calm]} />));
	expect(radios().map((radio) => radio.getAttribute("aria-label"))).toEqual(["Default text", "Loud", "Calm"]);
	expect((dom.document.querySelector("[role='radiogroup']") as unknown as HTMLElement).className).toContain("grid-cols-2");
});

test("made or imported captions take the chosen style, read again by name; the default when none or it is gone (#1723)", async () => {
	await setDefault(calm);
	const captions = [
		{ text: "plain", startTime: 0, duration: 1 },
		{ text: "styled", startTime: 1, duration: 1, style: { color: "#00ff00", fontSize: 4 } },
	];
	const asked: string[] = [];
	const edited: TextStylePreset = { ...loud, style: { ...loud.style, color: "#123456" } };
	let fail = false;
	const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async (url: string) => {
		asked.push(String(url));
		if (fail) throw new Error("offline");
		return String(url).endsWith("/default") ? Response.json({ preset: calm }) : Response.json([edited, calm]);
	}) as never);
	try {
		expect(await chosenCaptionPreset([loud])).toBeUndefined();
		expect(asked).toEqual([]);
		useCaptionChoicesStore.getState().setCaptionStyle("Loud");
		// Edited since the panel showed it: the new look applies.
		const chosen = await chosenCaptionPreset([loud]);
		expect(chosen?.style.color).toBe("#123456");
		expect(asked).toEqual(["/api/agent/presets"]);
		asked.length = 0;
		expect((await loadSubtitleFonts(captions, chosen))?.name).toBe("Loud");
		// The default is not read when a style was chosen.
		expect(asked).toEqual([]);
		expect((await loadSubtitleFonts(captions, undefined))?.name).toBe("Calm");
		// A styled file keeps its styles: no preset at all.
		expect(await loadSubtitleFonts([captions[1]], chosen)).toBeNull();
		// The read failed: the one the panel shows.
		fail = true;
		expect((await chosenCaptionPreset([loud]))?.style.color).toBe("#ff2200");
		fail = false;
		// Deleted since: the default.
		useCaptionChoicesStore.getState().setCaptionStyle("Gone");
		expect(await chosenCaptionPreset([loud])).toBeUndefined();
		// A name is kept as presets keep theirs, trimmed.
		useCaptionChoicesStore.getState().setCaptionStyle(" Loud ");
		expect((await chosenCaptionPreset([]))?.name).toBe("Loud");
	} finally {
		fetchSpy.mockRestore();
	}
});
