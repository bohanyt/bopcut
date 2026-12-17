import { afterAll, afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { MediaAsset } from "@/media/types";
import type { VideoElement } from "@/timeline";
import { fixture, getHost, video } from "@/timeline/__tests__/compound-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {},
	initializeGpuRenderer: async () => {},
	isGpuAvailable: () => false,
}));
// Loaded before the globals below: some modules choose their code by the presence of a document.
const { toast } = await import("sonner");
const { EditorCore } = await import("@/core");
const { useEditor } = await import("@/editor/use-editor");
const { LocaleProvider } = await import("@/i18n/provider");
const { buildDefaultEffectInstance } = await import("@/effects");
const { storageService } = await import("@/services/storage/service");
const { ClipEffectsTab } = await import("./effects-tab");
const { AssetChoices } = await import("@/media/components/asset-field");
const { useLutKind, useLutRemoval } = await import("./lut-field");

const dom = new Window({ url: "http://localhost:3000/" });
const globals = {
	window: dom,
	document: dom.document,
	navigator: dom.navigator,
	localStorage: dom.localStorage,
	Node: dom.Node,
	HTMLElement: dom.HTMLElement,
	HTMLInputElement: dom.HTMLInputElement,
	IS_REACT_ACT_ENVIRONMENT: true,
};
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
const CUBE = "LUT_1D_SIZE 2\n0 0 0\n1 0.9 0.8\n";
let root: Root | null = null;
let editor: ReturnType<typeof EditorCore.getInstance>;
let spies: { mockRestore: () => void }[] = [];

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
	for (const spy of spies.splice(0)) spy.mockRestore();
	EditorCore.reset();
});

const lut = (id: string, text = CUBE) => ({ id, name: `${id}.cube`, type: "lut", file: new File([text], `${id}.cube`), thumbnailUrl: `data:image/jpeg;base64,${id}` }) as MediaAsset;

/** A project with these LUTs, and a clip with a LUT effect that uses `mediaId`. Only what goes to the server is stubbed. */
function openProject({ luts = [], mediaId = "", loaded = true }: { luts?: MediaAsset[]; mediaId?: string; loaded?: boolean } = {}) {
	EditorCore.reset();
	editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	const effect = buildDefaultEffectInstance({ effectType: "lut", id: "fx" });
	effect.params = { ...effect.params, mediaId };
	getHost(scenes).tracks.main.elements = [{ ...video("clip", 0, 4), effects: [effect] } as VideoElement];
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes,
			currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as never,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	editor.media.setAssets({ assets: luts });
	if (loaded) editor.media.markProjectMediaLoaded({ projectId: "p" });
	spies.push(
		spyOn(storageService, "canStoreFile").mockResolvedValue({ canStore: true, availableBytes: null, reason: "estimate-unavailable" }),
		spyOn(storageService, "saveMediaAsset").mockResolvedValue(undefined as never),
		spyOn(storageService, "deleteMediaAsset").mockResolvedValue(undefined as never),
		spyOn(storageService, "promoteMediaAssets").mockResolvedValue(undefined as never),
		// Made on the call: a rejection made ahead of it is one nobody handles, which fails the test.
		spyOn(globalThis, "fetch").mockImplementation((async () => { throw new Error("no photo here"); }) as never),
	);
}
async function render(node: React.ReactNode) {
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="en">{node}</LocaleProvider>); });
}
async function show(options?: Parameters<typeof openProject>[0]) {
	openProject(options);
	function Panel() {
		const element = useEditor((e) => e.scenes.getActiveScene().tracks.main.elements[0]) as VideoElement;
		return <ClipEffectsTab element={element} trackId="t-main" />;
	}
	await render(<Panel />);
}
/** The list the field opens: its popover does not open without a browser. */
async function showChoices(options: Parameters<typeof openProject>[0], chosen: string[] = []) {
	openProject(options);
	function List() {
		const luts = useEditor((e) => e.media.getAssets());
		const value = useEditor(() => used().mediaId);
		return <AssetChoices assets={luts} kind={useLutKind()} removal={useLutRemoval()} value={String(value)} onChoose={(id) => chosen.push(id)} onImport={() => {}} importing={false} />;
	}
	await render(<List />);
}

const all = (selector: string) => [...dom.document.querySelectorAll(selector)] as unknown as HTMLElement[];
const one = (selector: string) => all(selector)[0];
const named = (name: string) => all("button").find((button) => button.textContent === name || button.getAttribute("aria-label") === name) as HTMLButtonElement;
const used = () => (editor.scenes.getActiveScene().tracks.main.elements[0] as VideoElement).effects?.[0].params ?? {};
const inProject = () => editor.media.getAssets().map(({ name }) => name);
const click = (target: HTMLElement) => act(async () => { target.click(); });
const undo = () => act(async () => { editor.command.undo(); });
const redo = () => act(async () => { editor.command.redo(); });
const errors = () => {
	const shown = spyOn(toast, "error").mockImplementation(() => "");
	spies.push(shown);
	return shown;
};
async function pick(...files: File[]) {
	const input = one("input[type=file]") as HTMLInputElement;
	Object.defineProperty(input, "files", { configurable: true, value: files });
	await act(async () => { input.dispatchEvent(new dom.Event("change", { bubbles: true }) as never); });
	for (let waited = 0; one("[data-asset-field]")?.getAttribute("aria-busy") && waited < 100; waited++) {
		await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
	}
}
const press = (target: HTMLElement, key: string) => act(async () => {
	target.dispatchEvent(new dom.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }) as never);
});

test("a project without LUTs asks for a file first, with nothing to choose or take off", async () => {
	await show();
	expect(one("[data-asset-field]").textContent).toBe("Import a LUT, a .cube file, to give the picture its look.Import .cube file");
	expect([one("[data-asset-trigger]"), named("Take the LUT off"), one("[data-asset-problem]")]).toEqual([undefined, undefined, undefined] as never);
	// Counted here and not by a spy: one another test left on every input would add its own calls.
	let opened = 0;
	one("input[type=file]").click = () => { opened++; };
	await click(named("Import .cube file"));
	expect(opened).toBe(1);
});

test("an imported LUT is used at once, in one Undo step with its import", async () => {
	await show();
	await pick(new File([CUBE], "Film Warm.cube"));
	expect(inProject()).toEqual(["Film Warm.cube"]);
	expect(used()).toEqual({ mediaId: editor.media.getAssets()[0].id, strength: 100 });
	expect(one("[data-asset-trigger]").getAttribute("aria-label")).toBe("LUT: Film Warm");
	expect(one("[data-asset-import]")).toBeUndefined();
	await undo();
	expect([inProject(), used().mediaId, editor.command.canUndo()]).toEqual([[], "", false]);
	await redo();
	expect([inProject(), used().mediaId]).toEqual([["Film Warm.cube"], editor.media.getAssets()[0].id]);
});

test("of several files the first is used and the rest join the project; one Undo takes all of them back", async () => {
	await show();
	await pick(new File([CUBE], "a.cube"), new File([CUBE], "b.cube"));
	expect(inProject()).toEqual(["a.cube", "b.cube"]);
	expect(used().mediaId).toBe(editor.media.getAssets()[0].id);
	await undo();
	expect([inProject(), editor.command.canUndo()]).toEqual([[], false]);
});

test("a setting changed while the file was read is kept", async () => {
	await show();
	const saving = Promise.withResolvers<never>();
	spies.push(spyOn(storageService, "saveMediaAsset").mockReturnValue(saving.promise));
	const input = one("input[type=file]") as HTMLInputElement;
	Object.defineProperty(input, "files", { configurable: true, value: [new File([CUBE], "a.cube")] });
	await act(async () => { input.dispatchEvent(new dom.Event("change", { bubbles: true }) as never); });
	expect(named("Importing…").disabled).toBe(true);
	await act(async () => { editor.timeline.updateClipEffectParams({ trackId: "t-main", elementId: "clip", effectId: "fx", params: { strength: 40 } }); });
	await act(async () => {
		saving.resolve(undefined as never);
		await new Promise((resolve) => setTimeout(resolve, 30));
	});
	expect(used()).toEqual({ mediaId: editor.media.getAssets()[0].id, strength: 40 });
});

test("a damaged LUT says why once and changes nothing; a file that is no .cube is never imported", async () => {
	const shown = errors();
	await show();
	await pick(new File(["LUT_1D_SIZE 2\n0 0 0\n"], "broken.cube"));
	expect(shown).toHaveBeenCalledTimes(1);
	expect([inProject(), used().mediaId, editor.command.canUndo()]).toEqual([[], "", false]);
	expect(named("Import .cube file").disabled).toBe(false);
	await pick(new File(["x"], "photo.png", { type: "image/png" }));
	expect(shown.mock.calls[1][0]).toBe("photo.png is not a .cube file.");
	expect(inProject()).toEqual([]);
});

test("a file that is in the project already is used again, not stored twice, and stays on Undo", async () => {
	const known = lut("film");
	await show({ luts: [known] });
	await pick(known.file as File);
	expect([inProject(), used().mediaId]).toEqual([["film.cube"], "film"]);
	await undo();
	expect([inProject(), used().mediaId]).toEqual([["film.cube"], ""]);
});

test("with LUTs to choose from, none is in use until one is chosen; the one in use can be taken off", async () => {
	await show({ luts: [lut("film")] });
	expect(one("[data-asset-trigger]").textContent).toBe("Choose a LUT");
	expect(named("Import .cube file")).toBeDefined();
	expect(named("Take the LUT off")).toBeUndefined();

	await act(async () => { root?.unmount(); });
	dom.document.body.innerHTML = "";
	await show({ luts: [lut("film")], mediaId: "film" });
	expect(one("[data-asset-trigger]").textContent).toBe("film");
	await click(named("Take the LUT off"));
	expect(used().mediaId).toBe("");
	await undo();
	expect([used().mediaId, editor.command.canUndo()]).toEqual(["film", false]);
});

test("a LUT missing from the project says so, and can be taken off or replaced", async () => {
	await show({ mediaId: "gone" });
	expect(one("[data-asset-problem]").textContent).toContain("The chosen LUT is missing from the project.");
	expect(one("[data-asset-problem]").getAttribute("role")).toBe("status");
	await pick(new File([CUBE], "again.cube"));
	expect(one("[data-asset-problem]")).toBeUndefined();
	await undo();
	expect(used().mediaId).toBe("gone");
	await click(named("Take the LUT off"));
	expect(used().mediaId).toBe("");
	expect(one("[data-asset-problem]")).toBeUndefined();
});

test("a LUT whose file is gone is named, and Retry reads it again", async () => {
	openProject({ mediaId: "gone" });
	(editor.media as unknown as { missing: unknown[] }).missing = [{ id: "gone", name: "Film.cube", error: "not in storage" }];
	const retried = spyOn(editor.media, "retryMissingMedia").mockResolvedValue([]);
	function Panel() {
		return <ClipEffectsTab element={useEditor((e) => e.scenes.getActiveScene().tracks.main.elements[0]) as VideoElement} trackId="t-main" />;
	}
	await render(<Panel />);
	expect(one("[data-asset-problem]").textContent).toContain("Film is missing from the project.");
	await click(named("Retry"));
	expect(retried.mock.calls[0][0]).toMatchObject({ projectId: "p", failures: [{ id: "gone" }] });
});

test("while the project's files still load, a LUT is not called missing", async () => {
	await show({ mediaId: "later", loaded: false });
	expect([one("[data-asset-problem]"), one("[data-asset-import]")?.textContent]).toEqual([undefined, "Import .cube file"] as never);
	expect(one("[data-asset-field]").textContent).toContain("Loading");
});

test("a LUT that cannot be read says why, with the others still to choose", async () => {
	await show({ luts: [lut("bad", "LUT_1D_SIZE 2\n0 0 0\n"), lut("good")], mediaId: "bad" });
	await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
	expect(one("[data-asset-problem]").textContent).toContain("bad cannot be read.The LUT is damaged: it has 1 colors instead of 2.");
	expect(one("[data-asset-trigger]")).toBeDefined();
	expect(all("button").filter(({ textContent }) => textContent === "Take the LUT off")).toHaveLength(1);
});

test("the list shows each LUT by picture and name; a click uses one, arrows move over them", async () => {
	const chosen: string[] = [];
	await showChoices({ luts: ["a", "b", "c", "d", "e"].map((id) => lut(id)), mediaId: "b" }, chosen);
	expect(all("[data-asset]").map(({ textContent }) => textContent)).toEqual(["a", "b", "c", "d", "e"]);
	expect(all("[data-asset] img")).toHaveLength(5);
	expect(all("[data-asset][aria-pressed=true]").map(({ dataset }) => dataset.asset)).toEqual(["b"]);
	expect(all("[data-asset][tabindex='0']").map(({ dataset }) => dataset.asset)).toEqual(["b"]);
	expect(all("input")).toHaveLength(0);
	const tile = (id: string) => one(`[data-asset="${id}"]`);
	await press(tile("b"), "ArrowDown");
	expect(dom.document.activeElement?.getAttribute("data-asset")).toBe("e");
	await press(tile("e"), "ArrowLeft");
	expect(dom.document.activeElement?.getAttribute("data-asset")).toBe("d");
	await click(tile("d"));
	expect(chosen).toEqual(["d"]);
});

test("a long list can be searched", async () => {
	await showChoices({ luts: Array.from({ length: 30 }, (_, at) => lut(`look ${at + 1}`)) });
	const search = one("input[aria-label='Search LUTs']") as HTMLInputElement;
	const type = (text: string) => act(async () => {
		Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, "value")?.set?.call(search, text);
		search.dispatchEvent(new dom.Event("input", { bubbles: true }) as never);
	});
	expect(all("[data-asset]")).toHaveLength(30);
	await type("LOOK 3");
	expect(all("[data-asset]").map(({ dataset }) => dataset.asset)).toEqual(["look 3", "look 30"]);
	await type("sepia");
	expect(one("[role=status]").textContent).toBe("No LUT has that name.");
});

test("only a LUT nothing uses can be removed, by its button or Delete, and Undo brings it back", async () => {
	await showChoices({ luts: ["a", "b", "c"].map((id) => lut(id)), mediaId: "a" });
	expect(all("[data-asset-remove]").map((button) => button.getAttribute("aria-label"))).toEqual(["Remove b from the project", "Remove c from the project"]);
	await press(one('[data-asset="a"]'), "Delete");
	expect(inProject()).toHaveLength(3);
	await click(one('[data-asset-remove="b"]'));
	expect(inProject()).toEqual(["a.cube", "c.cube"]);
	expect(dom.document.activeElement?.getAttribute("data-asset")).toBe("c");
	await press(one('[data-asset="c"]'), "Delete");
	expect(inProject()).toEqual(["a.cube"]);
	await undo();
	await undo();
	expect([inProject(), used().mediaId]).toEqual([["a.cube", "b.cube", "c.cube"], "a"]);
});
