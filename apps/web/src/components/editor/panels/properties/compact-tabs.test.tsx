import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { distributeWordTimings } from "@/text/caption";
import { fixture, rect, scene } from "@/timeline/__tests__/compound-fixtures";
import { TEXT_FIT_KEYS } from "@/text/fit";
import { TEXT_STYLE_KEYS } from "@/text/style";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {},
	initializeGpuRenderer: async () => {},
	isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");
const { useEditor } = await import("@/editor/use-editor");
const { LocaleProvider } = await import("@/i18n/provider");
const { CAPTION_GROUPS, CAPTION_WORD_GROUPS, MODEL3D_GROUPS, TEXT3D_GROUPS, TEXT_GROUPS, TRANSFORM_GROUPS, getPropertiesConfig, styleTabs } = await import("./registry");
const { EFFECT_TARGET_ELEMENT_TYPES } = await import("@/effects");
const { MASKABLE_ELEMENT_TYPES } = await import("@/timeline");
const { rowKeys } = await import("./components/element-params-tab");
const { frameAlignShift } = await import("./components/frame-align");
const { getBuiltInElementParams, model3dParams, text3dParams } = await import("@/params/registry");
const { MODEL3D_ANIMATION_KEYS } = await import("./components/model-animation-section");
const { PropertiesPanel } = await import("./index");

const keysOf = (groups: typeof TEXT_GROUPS) => groups.flatMap((group) => group.rows.flatMap(rowKeys));

describe("grouped settings", () => {
	test("the Text tab still offers every text setting, and Transform has opacity and blend mode", () => {
		// The width a text is kept inside is its place in the layout, not part of a style.
		expect([...keysOf([...TEXT_GROUPS, ...CAPTION_WORD_GROUPS]), "content"].sort()).toEqual([...TEXT_STYLE_KEYS, ...TEXT_FIT_KEYS, "content"].sort());
		// Text without timed words has no settings that only words use; a caption has its words' look first.
		expect(keysOf(TEXT_GROUPS).filter((key) => key.startsWith("caption."))).toEqual([]);
		expect(keysOf(CAPTION_GROUPS).sort()).toEqual([...TEXT_STYLE_KEYS].sort());
		expect(CAPTION_GROUPS[0]).toMatchObject({ titleKey: "text.wordLook", rows: ["caption.highlightColor", "caption.highlightScale", "caption.activeEnabled", "caption.activeColor", "caption.activeScale"] });
		expect(CAPTION_GROUPS[0].closedWhen).toBeUndefined();
		expect(keysOf(TRANSFORM_GROUPS)).toEqual(expect.arrayContaining([
			"transform.positionX", "transform.positionY", "transform.scaleX", "transform.scaleY", "transform.rotate",
			"opacity", "blendMode", "shake.intensity", "shake.frequency", "shake.rotation", "shake.seed",
		]));
		// The 3D tab shows every 3D setting once: the model, the Camera, Light and Shadow sections, and the
		// file's Animation section.
		expect([...keysOf(MODEL3D_GROUPS), ...MODEL3D_ANIMATION_KEYS].sort()).toEqual(model3dParams.map((param) => param.key).sort());
		// And that of a text every setting of text in 3D, but for its switch.
		expect(["text3d.enabled", ...keysOf(TEXT3D_GROUPS)].sort()).toEqual(text3dParams.map((param) => param.key).sort());
	});

	test("every clip that can have effects shows them in an Effects tab, so one an agent added can be changed or removed", () => {
		const without = EFFECT_TARGET_ELEMENT_TYPES.filter((type) =>
			!getPropertiesConfig({ element: { id: type, type, name: type, params: {} } as never, mediaAssets: [] }).tabs.some((tab) => tab.id === "effects"));
		expect(without).toEqual([]);
	});

	test("every clip that can have a mask shows it in a Masks tab, and each tab of a text and of a graphic has its own icon", () => {
		const tabsOf = (type: string, params: object = {}) => getPropertiesConfig({ element: { id: type, type, name: type, params } as never, mediaAssets: [] }).tabs;
		expect(MASKABLE_ELEMENT_TYPES.filter((type) => !tabsOf(type).some((tab) => tab.id === "masks"))).toEqual([]);
		for (const [type, params] of [["text", { "text3d.enabled": true }], ["graphic", {}]] as const) {
			const icons = tabsOf(type, params).map(({ icon }) => {
				const { type: component, props } = icon as { type: unknown; props: { icon?: unknown } };
				return props.icon ?? component;
			});
			expect(new Set(icons).size).toBe(icons.length);
		}
	});

	test("a setting with a slider has a row of its own, so the slider is wide enough to drag", () => {
		const squeezed = ([[[...TEXT_GROUPS, ...CAPTION_WORD_GROUPS], "text"], [TRANSFORM_GROUPS, "video"], [TEXT3D_GROUPS, "solid"]] as const).flatMap(([groups, type]) => {
			const params = type === "solid" ? text3dParams : getBuiltInElementParams({ type });
			return groups.flatMap((group) => group.rows)
				.filter((row): row is readonly [string, string] => Array.isArray(row))
				.flat()
				.filter((key) => {
					const param = params.find((candidate) => candidate.key === key);
					return param?.type === "number" && param.slider !== undefined;
				});
		});
		expect(squeezed).toEqual([]);
	});

	test("every text setting with a fixed range can be dragged on a slider; only the shake pattern is typed", () => {
		const typedOnly = getBuiltInElementParams({ type: "text" })
			.filter((param) => param.type === "number" && param.max !== undefined && param.slider === undefined)
			.map((param) => param.key);
		expect(typedOnly.sort()).toEqual(["shake.seed"]);
	});
});

const dom = new Window();
const globals = {
	window: dom,
	document: dom.document,
	navigator: dom.navigator,
	Node: dom.Node,
	HTMLElement: dom.HTMLElement,
	HTMLInputElement: dom.HTMLInputElement,
	HTMLTextAreaElement: dom.HTMLTextAreaElement,
	IS_REACT_ACT_ENVIRONMENT: true,
};
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let root: Root | null = null;

function Tab({ trackId, elementId, tabId }: { trackId: string; elementId: string; tabId: string }) {
	const editor = useEditor();
	useEditor((e) => e.scenes.getActiveSceneOrNull());
	const [selected] = editor.timeline.getElementsWithTracks({ elements: [{ trackId, elementId }] });
	if (!selected) return null;
	const config = getPropertiesConfig({ element: selected.element, mediaAssets: [] });
	const tab = config?.tabs.find((entry) => entry.id === tabId);
	return tab ? <>{tab.content({ trackId })}</> : null;
}

async function show(trackId: string, elementId: string, tabId: string, arrange = (made: ReturnType<typeof fixture>) => made) {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = arrange(fixture());
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes,
			currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as never,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="en"><Tab trackId={trackId} elementId={elementId} tabId={tabId} /></LocaleProvider>); });
	return editor;
}

beforeAll(() => {
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
});
afterAll(async () => {
	await dom.close();
	for (const [key, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else delete (globalThis as Record<string, unknown>)[key];
	}
});
afterEach(async () => {
	if (root) await act(async () => { root?.unmount(); });
	root = null;
	dom.document.body.innerHTML = "";
	EditorCore.reset();
});

/** The fields one can reach: those in a folded section are inert until it opens. */
const field = (label: string) => {
	const input = dom.document.querySelector(`input[aria-label="${label}"]`);
	if (!(input instanceof dom.HTMLInputElement)) throw new Error(`no field ${label}`);
	return input;
};
/** Types into a field as a person does: focus, the text, then leaving it. */
const type = async ({ label, text }: { label: string; text: string }) => {
	const input = field(label);
	await act(async () => { input.dispatchEvent(new dom.FocusEvent("focusin", { bubbles: true })); });
	await act(async () => {
		Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, "value")?.set?.call(input, text);
		input.dispatchEvent(new dom.InputEvent("input", { bubbles: true }));
	});
	await act(async () => { input.dispatchEvent(new dom.FocusEvent("focusout", { bubbles: true })); });
	return field(label).value;
};
const inputs = () => [...dom.document.querySelectorAll("input, textarea, [role=combobox], button[role=switch]")]
	.filter((node) => !node.closest("[inert]"))
	.map((node) => node.getAttribute("aria-label")).filter(Boolean);

describe("the tab strip", () => {
	test("an audio clip's sound and speed are one tab, its effects another; a video clip keeps its strip", async () => {
		const editor = await show("t-music", "music", "audio");
		const music = editor.scenes.getActiveScene().tracks.audio[0].elements[0];
		// CapCut's order and first name; the other styles keep bopcut's.
		const video = getPropertiesConfig({ element: { id: "v", type: "video", name: "v", params: {} } as never, mediaAssets: [] }).tabs;
		expect(styleTabs(video, { style: "premiere", type: "video" })).toBe(video);
		const capcut = styleTabs(video, { style: "capcut", type: "video" });
		expect(capcut.map((tab) => tab.id).filter((id) => id !== "audioEffects")).toEqual(["transform", "audio", "speed", "animation", "masks", "effects"]);
		expect(capcut[0].labelKey).toBe("properties.videoTab");
		expect(getPropertiesConfig({ element: music, mediaAssets: [] }).tabs.map((tab) => tab.id)).toEqual(["audio", "audioEffects"]);
		const panel = (trackId: string, elementId: string) => act(async () => {
			editor.selection.setSelectedElements({ elements: [{ trackId, elementId }] });
			root?.render(<LocaleProvider initialLocale="en"><PropertiesPanel /></LocaleProvider>);
		});
		// A Speed tab chosen before sound and speed were one: the Audio tab opens.
		const { usePropertiesStore } = await import("./stores/properties-store");
		usePropertiesStore.setState({ activeTabPerType: { audio: "speed" } });
		await panel("t-music", "music");
		expect([...dom.document.querySelectorAll("[data-properties-tabs] button")].map((button) => button.getAttribute("aria-label")))
			.toEqual(["Audio", "Audio effects"]);
		// In order: the sound, titled, a line naming its effects (they have their own tab), then Speed, then Tighten pauses.
		const at = (selector: string) => {
			const node = dom.document.querySelector(selector);
			if (!node) throw new Error(`no ${selector}`);
			return node;
		};
		const before = (a: ReturnType<typeof at>, b: ReturnType<typeof at>) => (a.compareDocumentPosition(b) & dom.Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
		const titles = [...dom.document.querySelectorAll("span.text-sm.font-medium")].map((node) => node.textContent);
		// The sound's own title names its part: no second one above it.
		expect(titles).toEqual(["Audio", "Speed", "Speed ramp", "Audio effects"]);
		expect(before(at('input[aria-label="Volume"]'), at("[data-audio-effects-summary]"))).toBe(true);
		expect(before(at("[data-audio-effects-summary]"), at('[role=slider][aria-label="Speed"]'))).toBe(true);
		expect(before(at('[role=slider][aria-label="Speed"]'), at("[data-tighten-pauses]"))).toBe(true);
		usePropertiesStore.setState({ activeTabPerType: {} });
		await panel("t-main", "bg");
		expect([...dom.document.querySelectorAll("[data-properties-tabs] button")].map((button) => button.getAttribute("aria-label")))
			.toEqual(["Transform", "Animation", "Audio", "Audio effects", "Speed", "Masks", "Effects"]);
	});
});

describe("one list", () => {
	const panelIn = async (style: "bopcut" | "capcut") => {
		const editor = await show("t-main", "bg", "transform");
		const { usePropertiesStore } = await import("./stores/properties-store");
		usePropertiesStore.setState({ activeTabPerType: {} });
		await act(async () => {
			editor.selection.setSelectedElements({ elements: [{ trackId: "t-main", elementId: "bg" }] });
			root?.render(<LocaleProvider key={style} initialLocale="en" initialStyle={style}><PropertiesPanel /></LocaleProvider>);
		});
		return usePropertiesStore;
	};
	const parts = () => [...dom.document.querySelectorAll("[data-properties-part]")].map((part) => part.getAttribute("data-properties-part"));
	const current = () => dom.document.querySelector("[aria-current='location']")?.getAttribute("data-properties-jump");

	test("a video clip's parts are one list; the icons jump in it and the part reached is remembered", async () => {
		const store = await panelIn("bopcut");
		expect(parts()).toEqual(["transform", "animation", "audio", "audioEffects", "speed", "masks", "effects"]);
		// Parts without a title of their own get one; the others keep theirs (no title twice).
		const titleOf = (id: string) => dom.document.querySelector(`[data-properties-part='${id}'] span.text-sm.font-medium`)?.textContent;
		expect([titleOf("transform"), titleOf("audio"), titleOf("speed"), titleOf("masks")]).toEqual(["Transform", "Audio", "Speed", "Masks"]);
		expect([...dom.document.querySelectorAll("[data-properties-part='speed'] span.text-sm.font-medium")].map((title) => title.textContent)).toEqual(["Speed", "Speed ramp"]);
		// An empty part is one row in the list, not a page of its own.
		expect([...dom.document.querySelectorAll("[data-empty-part]")].map((row) => row.closest("[data-properties-part]")?.getAttribute("data-properties-part"))).toEqual(["audioEffects", "masks", "effects"]);
		expect(current()).toBe("transform");
		await act(async () => { (dom.document.querySelector("[data-properties-jump='masks']") as unknown as HTMLElement).click(); });
		expect(current()).toBe("masks");
		expect(store.getState().activeTabPerType.video).toBe("masks");
		// Asked for from elsewhere (the timeline's effects badge): the list goes there.
		await act(async () => { store.getState().openTab({ elementType: "video", tabId: "effects" }); });
		expect(current()).toBe("effects");
		store.setState({ activeTabPerType: {} });
	});

	/** Lays the parts out 300 px apart in a 600 px view (happy-dom has no layout), and scrolls as a browser does. */
	const laidOut = () => {
		const box = dom.document.querySelector("[data-properties-list]") as unknown as HTMLElement;
		[...dom.document.querySelectorAll("[data-properties-part]")].forEach((part, index) => {
			Object.defineProperty(part, "offsetTop", { configurable: true, get: () => index * 300 });
			Object.defineProperty(part, "offsetHeight", { configurable: true, get: () => 300 });
		});
		let top = 0;
		Object.defineProperty(box, "scrollHeight", { configurable: true, get: () => 2700 });
		Object.defineProperty(box, "clientHeight", { configurable: true, get: () => 600 });
		Object.defineProperty(box, "scrollTop", { configurable: true, get: () => top, set: (value: number) => { top = Math.max(0, Math.min(value, 2100)); } });
		box.scrollTo = ((options: ScrollToOptions) => { box.scrollTop = options.top ?? 0; }) as typeof box.scrollTo;
		return {
			box,
			/** A scroll by hand to `to`. */
			scroll: (to: number) => act(async () => { box.scrollTop = to; box.dispatchEvent(new dom.Event("scroll") as unknown as Event); }),
			/** The browser says the scroll ended. */
			ended: () => act(async () => { box.dispatchEvent(new dom.Event("scrollend") as unknown as Event); }),
		};
	};
	const click = (selector: string) => act(async () => { (dom.document.querySelector(selector) as unknown as HTMLElement).click(); });

	test("an icon scrolls its part to the top; scrolling marks the part reached, but passing Masks keeps the clip's handles", async () => {
		const store = await panelIn("bopcut");
		const view = laidOut();
		await click("[data-properties-jump='audio']");
		expect(view.box.scrollTop).toBe(600);
		expect(current()).toBe("audio");
		expect(store.getState().activeTabPerType.video).toBe("audio");
		await view.ended();
		// Scrolled by hand to Speed: marked and remembered.
		await view.scroll(1200);
		expect([current(), store.getState().activeTabPerType.video]).toEqual(["speed", "speed"]);
		// On to Masks: marked, but not chosen, so the preview keeps moving the clip rather than a mask.
		await view.scroll(1550);
		expect([current(), store.getState().activeTabPerType.video]).toEqual(["masks", "speed"]);
		// A click in Masks chooses it, as its tab did.
		await act(async () => { dom.document.querySelector("[data-properties-part='masks'] [data-empty-part]")?.dispatchEvent(new dom.PointerEvent("pointerdown", { bubbles: true })); });
		expect(store.getState().activeTabPerType.video).toBe("masks");
		// The effects badge asked for twice: the second time it is already stored, and the list still goes there.
		await act(async () => { store.getState().openTab({ elementType: "video", tabId: "effects" }); });
		expect([view.box.scrollTop, current()]).toEqual([1800, "effects"]);
		await view.ended();
		await view.scroll(1550);
		expect([current(), store.getState().activeTabPerType.video]).toEqual(["masks", "effects"]);
		await act(async () => { store.getState().openTab({ elementType: "video", tabId: "effects" }); });
		expect([view.box.scrollTop, current()]).toEqual([1800, "effects"]);
		await view.ended();
		store.setState({ activeTabPerType: {}, request: null });
	});

	test("Masks, once chosen, keeps the mask's handles while any of it is in view", async () => {
		const store = await panelIn("bopcut");
		const view = laidOut();
		const stored = () => [current(), store.getState().activeTabPerType.video];
		await click("[data-properties-jump='masks']");
		await view.ended();
		expect(stored()).toEqual(["masks", "masks"]);
		// Its rows grew, or the person scrolled to them: Speed is at the top, with Masks under it.
		await view.scroll(1250);
		expect(stored()).toEqual(["masks", "masks"]);
		// All of it is out of view: the part at the top is the one worked on again.
		await view.scroll(850);
		expect(stored()).toEqual(["audio", "audio"]);
		// In view again by a scroll only: not chosen.
		await view.scroll(1250);
		expect(stored()).toEqual(["speed", "speed"]);
		// Chosen, and then a click in another part: that one.
		await click("[data-properties-jump='masks']");
		await view.ended();
		await act(async () => { dom.document.querySelector("[data-properties-part='speed']")?.dispatchEvent(new dom.PointerEvent("pointerdown", { bubbles: true })); });
		expect(stored()).toEqual(["speed", "speed"]);
		store.setState({ activeTabPerType: {}, request: null });
	});

	test("a scroll by hand while a jump runs is read once the jump ends", async () => {
		const store = await panelIn("bopcut");
		const view = laidOut();
		await click("[data-properties-jump='transform']");
		// Wheeled down to Speed before the smooth scroll ended: not read while it runs...
		await view.scroll(1200);
		expect(current()).toBe("transform");
		// ...but once it ends, the view decides.
		await view.ended();
		expect([current(), store.getState().activeTabPerType.video]).toEqual(["speed", "speed"]);
		store.setState({ activeTabPerType: {}, request: null });
	});

	test("a part stored for the kind that this clip lacks is kept, not replaced by the part it opens on", async () => {
		const editor = await show("t-main", "bg", "transform");
		const { usePropertiesStore } = await import("./stores/properties-store");
		// Stored from another video clip with a part this one does not have.
		usePropertiesStore.setState({ activeTabPerType: { video: "graphic" }, request: null });
		await act(async () => {
			editor.selection.setSelectedElements({ elements: [{ trackId: "t-main", elementId: "bg" }] });
			root?.render(<LocaleProvider key="bopcut-fallback" initialLocale="en" initialStyle="bopcut"><PropertiesPanel /></LocaleProvider>);
		});
		expect(current()).toBe("transform");
		expect(usePropertiesStore.getState().activeTabPerType.video).toBe("graphic");
		usePropertiesStore.setState({ activeTabPerType: {}, request: null });
	});

	test("the CapCut style keeps a tab each: one part shown at a time", async () => {
		const store = await panelIn("capcut");
		expect(parts()).toEqual([]);
		expect(dom.document.querySelector('[role=slider][aria-label="Speed"]')).toBeNull();
		await act(async () => { (dom.document.querySelector("[data-properties-tabs] button[aria-label='Speed']") as unknown as HTMLElement).click(); });
		expect(dom.document.querySelector('[role=slider][aria-label="Speed"]')).not.toBeNull();
		// The tabs are a row of names, and the open one is marked.
		const tabs = [...dom.document.querySelectorAll("[data-properties-tabs] button")];
		expect(tabs.map((tab) => tab.textContent)).toEqual(tabs.map((tab) => tab.getAttribute("aria-label") ?? ""));
		expect(tabs.filter((tab) => tab.getAttribute("aria-current")).map((tab) => tab.textContent)).toEqual(["Speed"]);
		store.setState({ activeTabPerType: {} });
	});
});

describe("a video clip's Transform tab", () => {
	test("position in a pair, one scale slider in percent, rotate and opacity in view; shake folded while off; no Blending tab", async () => {
		await show("t-main", "bg", "transform");
		const pairs = [...dom.document.querySelectorAll(".grid.grid-cols-2")].map((row) => [...row.querySelectorAll("input")].map((input) => input.getAttribute("aria-label")));
		expect(pairs).toEqual([["Position X", "Position Y"]]);
		expect(inputs()).toEqual(expect.arrayContaining(["Scale", "Uniform scale", "Rotate", "Opacity"]));
		expect(inputs()).not.toContain("Scale X");
		// Scale and opacity read in percent, each with a slider.
		expect(field("Scale").value).toBe("100");
		expect(field("Opacity").value).toBe("100");
		expect(dom.document.querySelectorAll('[role=slider][aria-label="Scale"], [role=slider][aria-label="Opacity"]').length).toBe(2);
		// Camera shake has a header and starts folded: its fields are not on the page.
		expect(dom.document.body.textContent).toContain("Camera shake");
		expect(inputs().some((label) => String(label).startsWith("Shake"))).toBe(false);
		const config = getPropertiesConfig({ element: EditorCore.getInstance().scenes.getActiveScene().tracks.main.elements[0], mediaAssets: [] });
		expect(config?.tabs.map((tab) => tab.id)).not.toContain("blending");
	});

	test("a negative scale typed in mirrors the clip, as dragging an edge handle past the centre does; zero is never kept", async () => {
		await show("t-main", "bg", "transform");
		const stored = (key: string) => EditorCore.getInstance().scenes.getActiveScene().tracks.main.elements[0].params?.[key];
		// Width and height each get a field once the scale is no longer uniform.
		await act(async () => { dom.document.querySelector('button[role=switch][aria-label="Uniform scale"]')?.dispatchEvent(new dom.MouseEvent("click", { bubbles: true })); });
		expect(await type({ label: "Scale X", text: "-100" })).toBe("-100");
		expect(stored("transform.scaleX")).toBe(-1);
		expect(await type({ label: "Scale Y", text: "-50" })).toBe("-50");
		expect(stored("transform.scaleY")).toBe(-0.5);
		// Nearer zero than the smallest scale: out to it, on the side that was typed.
		await type({ label: "Scale X", text: "0" });
		expect(stored("transform.scaleX")).toBe(0.01);
		await type({ label: "Scale X", text: "-0.1" });
		expect(stored("transform.scaleX")).toBe(-0.01);
		// Other settings keep their floor.
		await type({ label: "Opacity", text: "-1" });
		expect(stored("opacity")).toBe(0);
		await type({ label: "Opacity", text: "40" });
		expect(stored("opacity")).toBe(0.4);
	});

	test("the uniform scale sizes both sides by one factor: a mirrored side stays mirrored", async () => {
		await show("t-main", "bg", "transform");
		const stored = (key: string) => EditorCore.getInstance().scenes.getActiveScene().tracks.main.elements[0].params?.[key];
		expect(await type({ label: "Scale", text: "250" })).toBe("250");
		expect([stored("transform.scaleX"), stored("transform.scaleY")]).toEqual([2.5, 2.5]);
		await act(async () => { dom.document.querySelector('button[role=switch][aria-label="Uniform scale"]')?.dispatchEvent(new dom.MouseEvent("click", { bubbles: true })); });
		await type({ label: "Scale X", text: "-125" });
		await act(async () => { dom.document.querySelector('button[role=switch][aria-label="Uniform scale"]')?.dispatchEvent(new dom.MouseEvent("click", { bubbles: true })); });
		expect(field("Scale").value).toBe("250");
		await type({ label: "Scale", text: "50" });
		expect([stored("transform.scaleX"), stored("transform.scaleY")]).toEqual([-0.25, 0.5]);
	});

	test("Fill sizes a square video to cover a wide frame and Fit brings it back, each one Undo step", async () => {
		const editor = await show("t-main", "bg", "transform");
		const stored = () => {
			const params = editor.scenes.getActiveScene().tracks.main.elements[0].params ?? {};
			return [params["transform.scaleX"], params["transform.scaleY"]];
		};
		const press = (name: string) => act(async () => {
			dom.document.querySelector(`button[aria-label^="${name}:"]`)?.dispatchEvent(new dom.MouseEvent("click", { bubbles: true }));
		});
		// Without the picture's size there is nothing to fill.
		expect(dom.document.querySelector('button[aria-label^="Fill:"]')).toBeNull();
		await act(async () => { editor.media.setAssets({ assets: [{ id: "media-bg", name: "bg", type: "video", width: 1080, height: 1080 }] as never }); });

		// A 1:1 picture fits a 1920 × 1080 frame by its height; covering it takes 1920 / 1080 of that.
		await press("Fill");
		expect(stored()[0]).toBeCloseTo(1920 / 1080, 6);
		expect(stored()[1]).toBeCloseTo(1920 / 1080, 6);
		expect(field("Scale").value).toBe("178");
		await press("Fit");
		expect(stored()).toEqual([1, 1]);
		await act(async () => { editor.command.undo(); });
		expect(stored()[0]).toBeCloseTo(1920 / 1080, 6);
		expect(editor.timeline.isPreviewActive()).toBe(false);
	});

	test("the align buttons under Position move a clip to an edge or the middle of the frame, each one Undo step", async () => {
		const editor = await show("t-main", "bg", "transform");
		await act(async () => { editor.media.setAssets({ assets: [{ id: "media-bg", name: "bg", type: "video", width: 1080, height: 1080 }] as never }); });
		const position = () => {
			const params = editor.scenes.getActiveScene().tracks.main.elements[0].params ?? {};
			return [params["transform.positionX"] ?? 0, params["transform.positionY"] ?? 0];
		};
		const press = (name: string) => act(async () => {
			dom.document.querySelector(`[role=group][aria-label="Line up with the frame"] button[aria-label="${name}"]`)?.dispatchEvent(new dom.MouseEvent("click", { bubbles: true }));
		});
		// A square picture fits a 1920 x 1080 frame at 1080 x 1080; at 50% it is 540 x 540 in the middle.
		await type({ label: "Scale", text: "50" });
		await press("Align to the left of the frame");
		expect(position()).toEqual([-(960 - 270), 0]);
		await press("Align to the bottom of the frame");
		expect(position()).toEqual([-690, 1080 - 810]);
		expect(field("Position X").value).toBe("-690");
		await press("Center horizontally in the frame");
		expect(position()).toEqual([0, 270]);
		await act(async () => { editor.command.undo(); });
		expect(position()).toEqual([-690, 270]);
		expect(editor.timeline.isPreviewActive()).toBe(false);
	});

	test("the align buttons line up a compound clip by what it shows, not by its canvas", async () => {
		const editor = await show("t-clip", "clip", "transform", ([main]) => {
			// A square of 108 px, 200 px right of the middle.
			const square = { ...rect("square", 0, 10), params: { "transform.positionX": 200, "transform.scaleX": 0.1, "transform.scaleY": 0.1 } };
			const layer = { id: "t-square", name: "Layer", type: "graphic" as const, hidden: false, elements: [square] };
			const { definitionId: _, ...base } = rect("clip", 0, 10);
			const clip = { ...base, type: "compound", sceneId: "inside" };
			const track = { id: "t-clip", name: "Clip", type: "video", hidden: false, muted: false, elements: [clip] } as never;
			return [
				{ ...main, tracks: { ...main.tracks, overlay: [track] } },
				scene("inside", { overlay: [layer], main: { ...main.tracks.main, elements: [] }, audio: [] }),
			];
		});
		await act(async () => {
			dom.document.querySelector('button[aria-label="Align to the left of the frame"]')?.dispatchEvent(new dom.MouseEvent("click", { bubbles: true }));
		});
		expect(editor.scenes.getActiveScene().tracks.overlay[0].elements[0].params["transform.positionX"]).toBe(-(960 + 200 - 54));
	});

	test("a turned clip lines up by the box around it", () => {
		const canvasSize = { width: 1920, height: 1080 };
		// 200 x 100 turned a quarter: 100 wide and 200 tall on screen.
		const bounds = { cx: 960, cy: 540, width: 200, height: 100, rotation: 90 };
		const left = frameAlignShift({ bounds, canvasSize, align: "left" });
		expect(left.x).toBeCloseTo(-910, 6);
		expect(left.y).toBe(0);
		expect(frameAlignShift({ bounds, canvasSize, align: "top" }).y).toBeCloseTo(-440, 6);
		expect(frameAlignShift({ bounds, canvasSize, align: "right" }).x).toBeCloseTo(910, 6);
		expect(frameAlignShift({ bounds: { ...bounds, cx: 100 }, canvasSize, align: "center" }).x).toBeCloseTo(860, 6);
		expect(frameAlignShift({ bounds: { ...bounds, cy: 100 }, canvasSize, align: "middle" }).y).toBeCloseTo(440, 6);
	});
});

describe("a text clip's Text tab", () => {
	test("the text comes first, then its saved styles (open), then typography; folded sections for outline, shadow and background", async () => {
		await show("t-text", "title", "text");
		const first = dom.document.querySelector("textarea, input");
		expect(first?.tagName.toLowerCase()).toBe("textarea");
		const text = dom.document.body.textContent ?? "";
		for (const title of ["Outline", "Shadow", "Background", "Text style presets"]) expect(text).toContain(title);
		// It has no timed words: nothing here is about single words.
		for (const title of ["Word colors and sizes", "Lines and word reveal"]) expect(text).not.toContain(title);
		// Saved styles are one tap away: open, right under the text and before the typography.
		expect(dom.document.querySelector('input[aria-label="Preset name"]')?.closest("[inert]")).toBeNull();
		expect(text.indexOf("Text style presets")).toBeLessThan(text.indexOf("Outline"));
	});

	test("a caption's words come with their look right under them, open: the emphasized words' size is typed there", async () => {
		const editor = await show("t-text", "title", "text", (scenes) => scenes.map((scene) => ({
			...scene,
			tracks: { ...scene.tracks, overlay: scene.tracks.overlay.map((track) => ({
				...track,
				elements: track.elements.map((element) => element.id === "title" && element.type === "text"
					? { ...element, params: { ...element.params, content: "so big now" }, caption: distributeWordTimings("so big now", 3) } : element),
			})) },
		})) as never);
		const text = dom.document.body.textContent ?? "";
		const order = ["so big now", "big", "Word colors and sizes", "Emphasis word color", "Emphasis word size", "Make the spoken word stand out", "Outline", "Lines and word reveal"].map((title) => text.indexOf(title));
		expect(order).not.toContain(-1);
		expect(order.slice(2)).toEqual(order.slice(2).toSorted((a, b) => a - b));
		const size = [...dom.document.querySelectorAll("input")].find((input) => input.getAttribute("aria-label") === "Emphasis word size");
		expect(size?.closest("[inert]")).toBeNull();
		await type({ label: "Emphasis word size", text: "1.4" });
		const [title] = editor.timeline.getElementsWithTracks({ elements: [{ trackId: "t-text", elementId: "title" }] });
		expect(title.element.params["caption.highlightScale"]).toBe(1.4);
	});
});

describe("a video clip's Audio tab", () => {
	test("while the clip's own sound is on, Extract audio moves it to an audio clip of its own, one Undo step", async () => {
		const editor = await show("t-main", "bg", "audio");
		const extract = () => dom.document.querySelector("[data-extract-audio]");
		const video = () => editor.scenes.getActiveScene().tracks.main.elements[0] as { isSourceAudioEnabled?: boolean };
		const separated = () => editor.scenes.getActiveScene().tracks.audio.flatMap((track) => track.elements).length;
		const before = separated();
		// Without media that has sound, there is nothing to extract.
		expect(extract()).toBeNull();
		await act(async () => { editor.media.setAssets({ assets: [{ id: "media-bg", name: "bg", type: "video", hasAudio: true }] as never }); });
		expect(extract()?.textContent).toBe("Extract audio");
		await act(async () => { extract()?.dispatchEvent(new dom.MouseEvent("click", { bubbles: true })); });
		expect(video().isSourceAudioEnabled).toBe(false);
		expect(separated()).toBe(before + 1);
		// The note with Recover audio takes its place.
		expect(extract()).toBeNull();
		expect(dom.document.querySelector("[role=note]")).not.toBeNull();
		await act(async () => { editor.command.undo(); });
		expect(video().isSourceAudioEnabled).not.toBe(false);
		expect(separated()).toBe(before);
	});

	test("while the clip's own sound is off, a note says its sound settings change nothing and Recover audio brings the sound back", async () => {
		const editor = await show("t-main", "bg", "audio");
		const note = () => dom.document.querySelector("[role=note]");
		const video = () => editor.scenes.getActiveScene().tracks.main.elements[0] as { isSourceAudioEnabled?: boolean };
		const separated = () => editor.scenes.getActiveScene().tracks.audio.flatMap((track) => track.elements).length;
		const before = separated();
		expect(note()).toBeNull();

		await act(async () => {
			editor.media.setAssets({ assets: [{ id: "media-bg", name: "bg", type: "video", hasAudio: true }] as never });
			editor.timeline.toggleSourceAudioSeparation({ trackId: "t-main", elementId: "bg" });
		});
		expect(video().isSourceAudioEnabled).toBe(false);
		expect(separated()).toBe(before + 1);
		expect(note()?.textContent).toContain("This clip's own sound is off");
		expect(note()?.textContent).toContain("removes that audio clip");
		// The settings stay where they were.
		expect(inputs()).toContain("Volume");

		const recover = [...note()?.querySelectorAll("button") ?? []].find((button) => button.textContent === "Recover audio");
		await act(async () => { recover?.dispatchEvent(new dom.MouseEvent("click", { bubbles: true })); });
		expect(video().isSourceAudioEnabled).toBe(true);
		expect(separated()).toBe(before);
		expect(note()).toBeNull();
		await act(async () => { editor.command.undo(); });
		expect(video().isSourceAudioEnabled).toBe(false);
		expect(separated()).toBe(before + 1);
		expect(note()).not.toBeNull();
	});
});

test("a picture in a box can be shown whole in it or cover it; one without a box has no such setting", async () => {
	const picture = (params: object) => (made: ReturnType<typeof fixture>) => {
		const { tracks } = made.find(({ id }) => id === "main")!;
		tracks.main.elements = [{ ...rect("logo", 0, 4), type: "image", mediaId: "m", params } as never];
		return made;
	};
	const setting = () => dom.document.querySelectorAll("button[role='combobox'][aria-label='In its box']").length;
	await show("t-main", "logo", "transform", picture({ "box.shape": 2, "box.fit": "cover" }));
	expect(setting()).toBe(1);
	await act(async () => { root?.unmount(); });
	await show("t-main", "logo", "transform", picture({}));
	expect([setting(), dom.document.body.textContent?.includes("Opacity")]).toEqual([0, true]);
});
