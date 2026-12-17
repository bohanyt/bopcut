import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import type { CompoundElement, SceneTracks, TimelineElement } from "@/timeline";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { TooltipProvider } = await import("@/components/ui/tooltip");
const fonts = await import("@/fonts/google-fonts");
const { previewEditor } = await import("@/preview/__tests__/controller-harness");
const { t } = await import("@/timeline/__tests__/compound-fixtures");
const { DragDropController } = await import("@/timeline/controllers/drag-drop-controller");
const { TimelineDragSource } = await import("@/timeline/drag-source");
const { usePropertiesStore } = await import("@/components/editor/panels/properties/stores/properties-store");
const { getPropertiesConfig } = await import("@/components/editor/panels/properties/registry");
const { buildTemplate } = await import("../build");
const { BUILT_IN_TEMPLATES } = await import("../built-in");
const { useTemplateFocus } = await import("../focus");
const { placeTemplate } = await import("../place");
const { matchesTemplate, TemplatesView } = await import("./templates-view");
const { MultiTemplateSection, TemplateTab } = await import("./template-tab");

let dom: Window;
let root: Root;
let restoreGlobals: () => void;

beforeEach(async () => {
	dom = new Window();
	const globals = {
		window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, Element: dom.Element,
		HTMLElement: dom.HTMLElement, HTMLInputElement: dom.HTMLInputElement, HTMLTextAreaElement: dom.HTMLTextAreaElement, Image: dom.Image,
		ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
		getComputedStyle: dom.getComputedStyle.bind(dom), IS_REACT_ACT_ENVIRONMENT: true,
	};
	const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
	restoreGlobals = () => {
		for (const [key, descriptor] of originals) {
			if (descriptor) Object.defineProperty(globalThis, key, descriptor);
			else Reflect.deleteProperty(globalThis, key);
		}
	};
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as unknown as HTMLElement);
	spyOn(fonts, "loadFonts").mockResolvedValue(undefined);
	useTemplateFocus.setState({ elementId: null });
});
afterEach(async () => {
	await act(async () => root.unmount());
	await dom.close();
	restoreGlobals();
	mock.restore();
	EditorCore.reset();
	usePropertiesStore.setState({ activeTabPerType: {}, request: null });
});

const show = (node: ReactNode) => act(async () => root.render(<LocaleProvider initialLocale="en"><TooltipProvider>{node}</TooltipProvider></LocaleProvider>));
const all = (selector: string) => [...dom.document.querySelectorAll(selector)] as unknown as HTMLElement[];
const fire = (element: Element, type: string, init: object = {}) =>
	act(async () => { element.dispatchEvent(new (type.startsWith("key") ? dom.KeyboardEvent : dom.MouseEvent)(type, { bubbles: true, cancelable: true, ...init }) as never); });
const type = (field: HTMLElement, text: string) => act(async () => {
	field.focus();
	Object.getOwnPropertyDescriptor(dom.HTMLTextAreaElement.prototype, "value")!.set!.call(field, text);
	field.dispatchEvent(new dom.Event("input", { bubbles: true }) as never);
});
const every = ({ overlay, main, audio }: SceneTracks) => [...overlay, main, ...audio].flatMap(({ elements }) => elements as TimelineElement[]);

function editorWith(...starts: number[]) {
	const { editor } = previewEditor();
	const refs = starts.map((start) => editor.timeline.addTemplate({ ...buildTemplate({ definition: BUILT_IN_TEMPLATES[0], frame: { width: 1920, height: 1080 }, locale: "en" }), startTime: t(start) }));
	const clip = (index = 0) => every(editor.scenes.getActiveScene().tracks).find(({ id }) => id === refs[index].elementId) as CompoundElement;
	const title = (index = 0, scenes = editor.scenes.getScenes()) =>
		every(scenes.find(({ id }) => id === clip(index).sceneId)!.tracks).find(({ name }) => name === "title")!.params.content;
	return { editor, refs, clip, title };
}

test("the panel has every design with its name and picture; search finds one by what it is for, in both languages", async () => {
	previewEditor();
	await show(<TemplatesView />);
	const cards = () => all("[data-template-card]").map((card) => card.dataset.templateCard);
	expect(cards()).toEqual(BUILT_IN_TEMPLATES.map(({ id }) => id));
	expect(all("[data-template-card] img").map((image) => image.getAttribute("src"))).toEqual(BUILT_IN_TEMPLATES.map(({ id }) => `/templates/${id}-wide.webp`));
	expect(all("[data-template-card] button").map((button) => button.getAttribute("aria-label"))).toEqual(BUILT_IN_TEMPLATES.map(({ name }) => `Add ${name.en} at the playhead`));
	const found = (query: string) => BUILT_IN_TEMPLATES.filter((definition) => matchesTemplate(definition, query)).map(({ id }) => id);
	expect([found("subscribe"), found("berlangganan"), found("NAME peran"), found("nothing like it")]).toEqual([["ticket-follow"], ["ticket-follow"], ["margin-name"], []]);
	const titles = all("[role='radio']").find((button) => button.textContent === "Titles")!;
	await fire(titles, "click");
	expect(cards()).toEqual(BUILT_IN_TEMPLATES.filter(({ group }) => group === "titles").map(({ id }) => id));
});

test("a design is placed at the playhead above the video, its fields open and the playhead shows it", async () => {
	const { editor } = previewEditor();
	await show(<TemplatesView />);
	editor.playback.seek({ time: t(3) });
	await fire(all("[data-template-card='margin-name'] img")[0], "dblclick");
	const [ref] = editor.selection.getSelectedElements();
	const { tracks } = editor.scenes.getActiveScene();
	const clip = every(tracks).find(({ id }) => id === ref.elementId)!;
	expect([clip.type, clip.startTime, tracks.overlay.some(({ id }) => id === ref.trackId)]).toEqual(["compound", t(3), true]);
	expect(editor.playback.getCurrentTime()).toBe(t(3.7));
	expect(usePropertiesStore.getState().activeTabPerType.compound).toBe("compound");
	expect(useTemplateFocus.getState().elementId).toBe(ref.elementId);
	// Two quick clicks on the + are two clicks on the +, not a third one.
	await fire(all("[data-template-card='margin-name'] button")[0], "dblclick");
	expect(every(editor.scenes.getActiveScene().tracks).filter(({ type }) => type === "compound")).toHaveLength(1);
});

test("a design is not placed in another project than the one it was added in", async () => {
	const { editor } = previewEditor();
	let loaded = () => {};
	spyOn(fonts, "loadFonts").mockImplementation(() => new Promise((resolve) => { loaded = () => resolve(); }));
	const placing = placeTemplate({ editor, id: "margin-name", locale: "en", startTime: t(0) });
	const project = editor.project.getActive();
	editor.project.setActiveProject({ project: { ...project, metadata: { ...project.metadata, id: "other" } } });
	loaded();
	expect(await placing).toBe(false);
	expect(every(editor.scenes.getActiveScene().tracks).some(({ type }) => type === "compound")).toBe(false);
});

test("the Template tab: typing shows at once, Enter saves it as one Undo step", async () => {
	const { editor, refs, clip, title } = editorWith(0);
	const [tab] = getPropertiesConfig({ element: clip(), mediaAssets: [], isTemplate: true }).tabs;
	expect([tab.id, tab.labelKey]).toEqual(["compound", "template.tab"]);
	useTemplateFocus.setState({ elementId: refs[0].elementId });
	await show(<TemplateTab element={clip()} trackId={refs[0].trackId} />);
	const fields = () => all("[data-template-fields] textarea") as unknown as HTMLTextAreaElement[];
	expect(fields().map((field) => [field.getAttribute("aria-label"), field.value])).toEqual([["Name", "Sari Wulandari"], ["Role", "Marine biologist"]]);
	// The cursor is in the first text, which is selected.
	expect([dom.document.activeElement === (fields()[0] as never), useTemplateFocus.getState().elementId]).toEqual([true, null]);
	await type(fields()[0], "Ra");
	await type(fields()[0], "Rani");
	expect([title(), title(0, editor.timeline.getPreviewScenes())]).toEqual(["Sari Wulandari", "Rani"]);
	await fire(fields()[0], "keydown", { key: "Enter", shiftKey: true });
	expect(title()).toBe("Sari Wulandari");
	await fire(fields()[0], "keydown", { key: "Enter" });
	expect([title(), fields()[0].value, editor.timeline.isPreviewActive()]).toEqual(["Rani", "Rani", false]);
	await act(async () => editor.command.undo());
	expect([title(), fields()[0].value]).toEqual(["Sari Wulandari", "Sari Wulandari"]);
	// Escape drops what was typed.
	await type(fields()[0], "Nobody");
	await fire(fields()[0], "keydown", { key: "Escape" });
	await act(async () => fields()[0].blur());
	expect([title(), fields()[0].value, editor.timeline.isPreviewActive()]).toEqual(["Sari Wulandari", "Sari Wulandari", false]);
});

test("what an agent changes in the template while the person types in it stays", async () => {
	const { editor, refs, clip } = editorWith(0);
	await show(<TemplateTab element={clip()} trackId={refs[0].trackId} />);
	const [name] = all("[data-template-fields] textarea");
	await type(name, "Rani");
	const { fillTemplate } = await import("../fields");
	await act(async () => { editor.scenes.setScenes({ scenes: editor.scenes.getScenes().map((scene) => (scene.id === clip().sceneId ? fillTemplate(scene, { subtitle: "Diver" }) : scene)) }); });
	await act(async () => name.blur());
	expect((all("[data-template-fields] textarea") as unknown as HTMLTextAreaElement[]).map(({ value }) => value)).toEqual(["Rani", "Diver"]);
});

test("the Template tab says how its edges work, and Reset brings the design back", async () => {
	const { editor, refs, clip, title } = editorWith(0);
	const { fillByPerson } = await import("../fields");
	editor.timeline.changeTemplates({ sceneIds: [clip().sceneId], change: (scene) => fillByPerson(scene, { title: "Rani" }) });
	await show(<TemplateTab element={clip()} trackId={refs[0].trackId} />);
	expect(dom.document.body.textContent).toContain("These parts keep their length when you stretch the clip");
	const button = (name: string) => all("button").find(({ textContent }) => textContent === name)!;
	await fire(button("Reset to template"), "click");
	await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
	expect(title()).toBe("Sari Wulandari");
	await act(async () => editor.command.undo());
	expect(title()).toBe("Rani");
	await act(async () => { editor.timeline.splitElements({ elements: [refs[0]], splitTime: t(2) }); });
	await show(<TemplateTab element={clip()} trackId={refs[0].trackId} />);
	expect(dom.document.body.textContent).toContain("This clip shows only a part of the template, so its edges trim it instead of stretching it");
});

test("the fields of a design are named in the language of the interface, whoever placed it; a name somebody gave stays", async () => {
	const { editor, refs: [ref] } = editorWith(0);
	const element = every(editor.scenes.getActiveScene().tracks).find(({ id }) => id === ref.elementId) as CompoundElement;
	editor.timeline.changeTemplates({ sceneIds: [element.sceneId], change: (scene) => ({
		...scene, template: { ...scene.template!, fields: scene.template!.fields.map((field) => (field.id === "paper" ? { ...field, name: "Card" } : field)) },
	}) });
	await act(async () => root.render(<LocaleProvider initialLocale="id"><TooltipProvider><TemplateTab element={element} trackId={ref.trackId} /></TooltipProvider></LocaleProvider>));
	const shown = dom.document.querySelector("[data-template-fields]")!.textContent;
	for (const name of ["Nama", "Peran", "Aksen", "Card"]) expect(shown).toContain(name);
	expect(shown).not.toContain("Role");
});

test("several templates selected: a field they share shows Mixed when they differ, and changes all of them in one step", async () => {
	const { editor, refs, clip, title } = editorWith(0, 5);
	const { fillByPerson } = await import("../fields");
	editor.timeline.changeTemplates({ sceneIds: [clip(1).sceneId], change: (scene) => fillByPerson(scene, { title: "Rani" }) });
	await show(<MultiTemplateSection refs={refs} />);
	const fields = () => all("textarea") as unknown as HTMLTextAreaElement[];
	expect(fields().map(({ value, placeholder }) => [value, placeholder])).toEqual([["", "Mixed"], ["Marine biologist", ""]]);
	await type(fields()[0], "Ayu");
	await act(async () => fields()[0].blur());
	expect([title(0), title(1), fields()[0].value]).toEqual(["Ayu", "Ayu", "Ayu"]);
	await act(async () => editor.command.undo());
	expect([title(0), title(1)]).toEqual(["Sari Wulandari", "Rani"]);
	await show(<MultiTemplateSection refs={[refs[0]]} />);
	expect(fields()).toHaveLength(0);
});

test("a design dropped on Main gets a new track right above it; dropped on a video layer it goes there", async () => {
	const { editor, refs } = editorWith(8);
	const rect = { left: 0, top: 0, width: 1200, height: 400, right: 1200, bottom: 400 };
	const dragSource = new TimelineDragSource();
	const dataTransfer = { types: [], files: [], setData() {} } as unknown as DataTransfer;
	const added: unknown[] = [];
	const controller = new DragDropController({ configRef: { current: {
		dragSource, zoomLevel: 1,
		getContainerEl: () => ({ getBoundingClientRect: () => rect }) as HTMLDivElement, getHeaderEl: () => null,
		getTracksScrollEl: () => ({ scrollLeft: 0, scrollTop: 0, getBoundingClientRect: () => rect }) as HTMLDivElement,
		getActiveProjectFps: () => ({ numerator: 30, denominator: 1 }),
		startMediaImport: () => null, getSceneId: () => "main", getSceneTracks: () => editor.scenes.getActiveScene().tracks,
		getCurrentPlayheadTime: () => t(0), getMediaAssets: () => [], importMediaFile: async () => null,
		executeCommand: () => {}, insertElement: () => {}, addClipEffect: () => {},
		addTemplate: (args) => { added.push(args); },
	} } });
	dragSource.begin({ dataTransfer, dragData: { type: "template", id: "margin-name", name: "Margin name", duration: 5 } });
	const { getTrackHeight } = await import("@/timeline/components/track-layout");
	const { TIMELINE_TRACK_GAP_PX } = await import("@/timeline/components/layout");
	const { overlay } = editor.scenes.getActiveScene().tracks;
	const middleOf = (index: number) => [...overlay, { type: "video" as const }].slice(0, index).reduce((sum, track) => sum + getTrackHeight({ type: track.type }) + TIMELINE_TRACK_GAP_PX, 0) + 10;
	const drop = (index: number) => {
		const at = { clientX: 100, clientY: middleOf(index), preventDefault() {}, dataTransfer } as unknown as React.DragEvent;
		controller.onDragOver(at);
		expect(controller.dropTarget?.trackIndex === overlay.length ? controller.dropTarget.isNewTrack : true).toBe(true);
		controller.onDrop(at);
		return added.at(-1);
	};
	const layer = overlay.findIndex(({ id }) => id === refs[0].trackId);
	expect(drop(layer)).toMatchObject({ id: "margin-name", trackId: refs[0].trackId });
	expect(drop(overlay.length)).toMatchObject({ id: "margin-name", newTrackAt: overlay.length });
	// Placed there: still above Main, which stays as it was.
	const { main } = editor.scenes.getActiveScene().tracks;
	const ref = editor.timeline.addTemplate({ ...buildTemplate({ definition: BUILT_IN_TEMPLATES[0], frame: { width: 1920, height: 1080 }, locale: "en" }), startTime: t(1), newTrackAt: overlay.length });
	expect([editor.scenes.getActiveScene().tracks.overlay.at(-1)?.id, editor.scenes.getActiveScene().tracks.main]).toEqual([ref.trackId, main]);
});
