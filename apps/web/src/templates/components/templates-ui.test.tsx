import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { Canvas, createCanvas, loadImage } from "@napi-rs/canvas";
import { Window } from "happy-dom";
import { act, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import { getTextMeasurementContext, measureTextElement, resetTextMeasurementContext } from "@/text/measure-element";
import type { MediaAsset } from "@/media/types";
import type { CompoundElement, ImageElement, SceneTracks, TextElement, TimelineElement } from "@/timeline";
import type { TemplateFile } from "../file";
import type { TemplateHead } from "../own-types";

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
const { fillByPerson, readTemplateFields } = await import("../fields");
const { checkTemplateFile } = await import("../file");
const { useTemplateFocus } = await import("../focus");
const { useOwnTemplates } = await import("../own");
const { saveDraft, freeName, isCopyOf } = await import("../save-draft");
const { requestSaveTemplate, saveFromDraft } = await import("./save-template-dialog");
const { useSaveTemplateRequest } = await import("./save-template-host");
const { readPictures } = await import("../picture-reading");
const { deleteTemplate } = await import("./own-template-card");
const { createTranslator } = await import("@/i18n/translate");
const { toast } = await import("sonner");
const { placeTemplate } = await import("../place");
const { mapClips } = await import("../tracks");
const { matchesTemplate, TemplatesView } = await import("./templates-view");
const { MultiTemplateSection, TemplateTab } = await import("./template-tab");

/** The workspace's templates as the server has them, and what it was asked. */
let server: Map<string, TemplateFile>;
let asked: string[];
const headOf = (id: string, { name, group, frame, duration, in: start, out, fonts }: TemplateFile): TemplateHead =>
	({ id, name, group, frame, duration, in: start, out, fonts, fields: [], hash: `hash of ${name}` });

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
	spyOn(fonts, "unavailableFonts").mockResolvedValue([]);
	useTemplateFocus.setState({ elementId: null });
	useOwnTemplates.setState(useOwnTemplates.getInitialState());
	server = new Map();
	asked = [];
	spyOn(globalThis, "fetch").mockImplementation((async (url: string, init?: RequestInit) => {
		const id = new URL(url, "http://localhost").searchParams.get("id");
		const method = init?.method ?? "GET";
		asked.push(`${method} ${id ?? "all"}`);
		const heads = () => [...server.entries()].map(([key, file]) => headOf(key, file));
		if (method === "GET" && !id) return Response.json({ templates: heads(), problems: [] });
		if (method === "POST") {
			const { file, replace } = JSON.parse(String(init!.body)) as { file: TemplateFile; replace: boolean };
			const key = replace ? file.id : (file.id ?? file.name.toLowerCase().replaceAll(" ", "-"));
			server.set(key, checkTemplateFile({ ...file, id: key }));
			return Response.json(headOf(key, server.get(key)!));
		}
		const file = id ? server.get(id) : undefined;
		if (!file) return Response.json({ error: "none" }, { status: 404 });
		if (method === "DELETE") server.delete(id!);
		return Response.json({ file, hash: `hash of ${file.name}` });
	}) as unknown as typeof fetch);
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
	expect([found("subscribe"), found("berlangganan"), found("NAME peran"), found("nothing like it")]).toEqual([["ticket-follow"], ["ticket-follow"], ["margin-name", "ticket-name", "slab-name"], []]);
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
	const asked = new Promise<void>((began) => {
		spyOn(fonts, "loadFonts").mockImplementation(() => new Promise((resolve) => { loaded = () => resolve(); began(); }));
	});
	const placing = placeTemplate({ editor, id: "margin-name", locale: "en", startTime: t(0) });
	await asked;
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

test("a newer version of a design shows on its clips; this one or all of them take it in one step, with what was filled in", async () => {
	const { editor, refs, clip, title } = editorWith(0, 5, 10);
	await act(async () => saveAs(editor, [refs[0]], "My strip"));
	for (const startTime of [t(5), t(10)]) await act(async () => { await placeTemplate({ editor, id: "my-strip", locale: "en", startTime }); });
	const copies = () => editor.scenes.getScenes().filter(({ template }) => template?.from?.id === "my-strip");
	const texts = () => copies().map(({ tracks }) => ["title", "subtitle"].map((name) => every(tracks).find((part) => part.name === name)!.params.content));
	const [first, second] = copies();
	const [nameField] = first.template!.fields;
	editor.timeline.changeTemplates({ sceneIds: [first.id], change: (scene) => fillByPerson(scene, { [nameField.id]: "Rani" }) });
	const tab = () => show(<TemplateTab element={clip()} trackId={refs[0].trackId} />);
	await tab();
	expect(all("[data-template-newer]")).toEqual([]);
	const colors = () => copies().map((scene) => readTemplateFields(scene).find(({ kind }) => kind === "color")!.value);
	// The design is saved again in another color, with other words of its own.
	const file = server.get("my-strip")!;
	const newer = JSON.parse(JSON.stringify(file).replaceAll("Sari Wulandari", "Full name").replaceAll("Marine biologist", "Role").replaceAll("#C81D34", "#00AA55")) as TemplateFile;
	server.set("my-strip", { ...newer, name: "My strip 2" });
	await act(async () => root.render(null));
	await tab();
	const button = (name: string) => all("[data-template-newer] button").find(({ textContent }) => textContent === name)!;
	expect(all("[data-template-newer] button").map(({ textContent }) => textContent)).toEqual(["Update this", "Update all 3 in this project"]);
	const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
	await fire(button("Update this"), "click");
	await settle();
	// The words of the clip it was made from are this video's, also where nobody typed them again.
	expect([texts(), colors()]).toEqual([[["Rani", "Marine biologist"], ["Sari Wulandari", "Marine biologist"], ["Sari Wulandari", "Marine biologist"]], ["#00AA55", "#C81D34", "#C81D34"]]);
	expect(all("[data-template-newer]")).toEqual([]);
	await act(async () => editor.command.undo());
	expect(all("[data-template-newer]").length).toBe(1);
	// A locked clip keeps the version it has.
	const locked = every(editor.scenes.getActiveScene().tracks).find((element) => element.type === "compound" && element.sceneId === second.id)!;
	const trackOf = [...editor.scenes.getActiveScene().tracks.overlay].find(({ elements }) => elements.some(({ id }) => id === locked.id))!;
	await act(async () => editor.timeline.setElementsLocked({ elements: [{ trackId: trackOf.id, elementId: locked.id }], locked: true }));
	await tab();
	await fire(button("Update all 2 in this project"), "click");
	await settle();
	expect([texts(), colors()]).toEqual([[["Rani", "Marine biologist"], ["Sari Wulandari", "Marine biologist"], ["Full name", "Role"]], ["#00AA55", "#C81D34", "#00AA55"]]);
	await act(async () => editor.command.undo());
	expect(colors()).toEqual(["#C81D34", "#C81D34", "#C81D34"]);
	expect(title()).toBe("Rani");
});

test("a template in a Mix of another shape can be laid out for it, with one click", async () => {
	const { editor, refs, clip } = editorWith(0);
	await show(<TemplateTab element={clip()} trackId={refs[0].trackId} />);
	const button = () => all("[data-template-fit-frame]")[0];
	expect(button()).toBeUndefined();
	spyOn(editor.project, "getCanvasSizeOrNull").mockReturnValue({ width: 1080, height: 1920 });
	await act(async () => editor.timeline.changeTemplates({ sceneIds: [clip().sceneId], change: (scene) => fillByPerson(scene, { title: "Rani" }) }));
	await show(<TemplateTab key="again" element={clip()} trackId={refs[0].trackId} />);
	await fire(button(), "click");
	await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
	const content = editor.scenes.getScenes().find(({ id }) => id === clip().sceneId)!;
	expect([content.template!.frame, button()]).toEqual([{ width: 1080, height: 1920 }, undefined] as never);
	expect(every(content.tracks).find(({ name }) => name === "title")!.params.content).toBe("Rani");
	await act(async () => editor.command.undo());
	expect(button().textContent).toBe("Fit to this frame");
	// Something locked inside keeps the whole as it is; the person is told.
	const told = spyOn(toast, "info").mockReturnValue("");
	editor.timeline.changeTemplates({ sceneIds: [clip().sceneId], change: (scene) => ({ ...scene, tracks: mapClips(scene.tracks, (part) => (part.name === "title" ? { ...part, locked: true } : part)) }) });
	const now = () => editor.scenes.getScenes().find(({ id }) => id === clip().sceneId);
	const before = now();
	await fire(button(), "click");
	await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
	await fire(all("button").find(({ textContent }) => textContent === "Reset to template")!, "click");
	await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
	expect([now() === before, told.mock.calls.length]).toEqual([true, 2]);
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

const en = createTranslator("en");
type Editor = ReturnType<typeof previewEditor>["editor"];
/** Its pictures as they are, read without a browser. */
const pictures = (draft: ReturnType<typeof saveDraft>) => readPictures({
	tracks: draft.content.tracks, assets: EditorCore.getInstance().media.getAssets(),
	load: async (file) => { const image = await loadImage(Buffer.from(await file.arrayBuffer())); return { image: image as never, width: image.width, height: image.height }; },
});
/** Saved as it is offered, without pictures on its card. */
const saveAs = async (editor: Editor, clips: { trackId: string; elementId: string }[], name: string, replace?: string) => {
	const draft = saveDraft(editor, clips, useOwnTemplates.getState().templates ?? []);
	return saveFromDraft({
		editor, draft, name, group: draft.group, timing: draft.timing, pictures: await pictures(draft), replace, strip: async () => undefined,
		rows: draft.choices.map((choice) => ({ ...choice, name: choice.name ?? choice.id })),
	});
};

test("clips saved as a template become one compound clip that is it, in one Undo step; a placed one has the same fields", async () => {
	const { editor } = previewEditor();
	editor.timeline.insertElement({ element: { type: "text", name: "Text", startTime: t(0), duration: t(4), trimStart: t(0), trimEnd: t(0), params: { content: "Episode 12", color: "#C81D34" } } as never, placement: { mode: "newTrack" } } as never);
	const { tracks } = editor.scenes.getActiveScene();
	const track = tracks.overlay.find(({ elements }) => elements.some(({ type }) => type === "text"))!;
	const clips = [{ trackId: track.id, elementId: track.elements[0].id }];
	const before = editor.scenes.getScenes();
	const draft = saveDraft(editor, clips);
	// Its largest text is the name offered, and nothing on the timeline changed yet.
	expect([draft.name, draft.group, draft.whole, editor.scenes.getScenes() === before]).toEqual(["Episode 12", "titles", true, true]);
	await act(async () => saveAs(editor, clips, "Episode opener"));
	expect([...server.keys()]).toEqual(["episode-opener"]);
	const made = editor.scenes.getScenes().find(({ template }) => template)!;
	expect([made.template!.from, made.template!.fields.map(({ id }) => id)]).toEqual([
		{ id: "episode-opener", hash: "hash of Episode opener", made: { in: t(0), out: t(0), values: { color1: "#C81D34" } } }, ["title", "color1"],
	]);
	expect(every(editor.scenes.getActiveScene().tracks).some(({ type, name }) => type === "compound" && name === "Episode opener")).toBe(true);

	await act(async () => { await placeTemplate({ editor, id: "episode-opener", locale: "en", startTime: t(10) }); });
	const placed = editor.scenes.getScenes().filter(({ template }) => template);
	expect(placed.map(({ template }) => template!.fields.map(({ id }) => id))).toEqual([["title", "color1"], ["title", "color1"]]);
	act(() => { editor.command.undo(); editor.command.undo(); });
	expect(editor.scenes.getScenes().map(({ id }) => id)).toEqual(before.map(({ id }) => id));
	expect(editor.scenes.getActiveScene().tracks.overlay.some(({ elements }) => elements.some(({ id }) => id === clips[0].elementId))).toBe(true);
});

test("a text that can be changed gets the width there is for it, in the file and on the timeline, and looks the same", async () => {
	const canvas = Object.getOwnPropertyDescriptor(globalThis, "OffscreenCanvas");
	Object.defineProperty(globalThis, "OffscreenCanvas", { configurable: true, writable: true, value: Canvas });
	resetTextMeasurementContext();
	try {
		const { editor } = previewEditor();
		editor.timeline.insertElement({ element: { type: "text", name: "Text", startTime: t(0), duration: t(4), trimStart: t(0), trimEnd: t(0), params: { content: "Episode 12", fontSize: 8 } } as never, placement: { mode: "newTrack" } } as never);
		const { overlay } = editor.scenes.getActiveScene().tracks;
		const track = overlay.find(({ elements }) => elements.some(({ type }) => type === "text"))!;
		const typed = track.elements[0] as TextElement;
		const boundsOf = (element: TextElement) => measureTextElement({ element, canvasHeight: 1080, localTime: 0, ctx: getTextMeasurementContext() }).visualRect;
		await act(async () => saveAs(editor, [{ trackId: track.id, elementId: typed.id }], "Episode opener"));
		const { template, tracks } = editor.scenes.getScenes().find(({ template }) => template)!;
		const now = every(tracks)[0] as TextElement;
		expect(Number(now.params["fit.width"])).toBeGreaterThan(1500);
		expect(now.params["fit.lines"]).toBe(2);
		expect(boundsOf(now)).toEqual(boundsOf(typed));
		expect(template!.fields[0].fits).toBeGreaterThan(15);
		const file = server.get("episode-opener")!;
		expect([every(file.tracks)[0].params["fit.width"], file.fields[0].fits]).toEqual([now.params["fit.width"], template!.fields[0].fits]);
	} finally {
		if (canvas) Object.defineProperty(globalThis, "OffscreenCanvas", canvas);
		else Reflect.deleteProperty(globalThis, "OffscreenCanvas");
		resetTextMeasurementContext();
	}
});

test("changed and saved over the one it came from, it keeps its id; Reset then brings that version", async () => {
	const { editor, refs, title } = editorWith(0);
	await act(async () => saveAs(editor, refs, "My strip"));
	const content = () => editor.scenes.getScenes().find(({ template }) => template)!;
	expect(content().template!.from!.id).toBe("my-strip");
	act(() => editor.timeline.changeTemplates({ sceneIds: [content().id], change: (scene) => ({ ...scene, tracks: JSON.parse(JSON.stringify(scene.tracks).replace("Sari Wulandari", "Rani")) }) }));
	await act(async () => { await useOwnTemplates.setState({ templates: [headOf("my-strip", server.get("my-strip")!)] }); });
	const draft = saveDraft(editor, refs, useOwnTemplates.getState().templates!);
	expect(draft.name).toBe("My strip");
	// Only this version of it is what it replaces without a question.
	expect([content().template!.from!, { id: "my-strip", hash: "of another one" }, { ...content().template!.from!, id: "other" }].map((head) => isCopyOf(draft, head))).toEqual([true, false, false]);
	await act(async () => saveAs(editor, refs, "My strip", "my-strip"));
	expect([[...server.keys()], JSON.stringify(server.get("my-strip")).includes("Rani")]).toEqual([["my-strip"], true]);
	const { remakeTemplates } = await import("../remake");
	editor.timeline.changeTemplates({ sceneIds: [content().id], change: (scene) => fillByPerson(scene, Object.fromEntries(scene.template!.fields.slice(0, 1).map(({ id }) => [id, "Ayu"]))) });
	expect(title()).toBe("Ayu");
	await remakeTemplates({ editor, sceneIds: [content().id], locale: "en" });
	expect(title()).toBe("Rani");
	server.clear();
	await expect(remakeTemplates({ editor, sceneIds: [content().id], locale: "en" })).rejects.toThrow("none");
	expect(freeName([headOf("a", checkTemplateFile({ ...(await fileWith("Opener")) })), headOf("b", await fileWith("opener 2"))], " Opener ")).toBe("Opener 3");
});
const fileWith = async (name: string): Promise<TemplateFile> => {
	const { editor, refs } = editorWith(0);
	const draft = saveDraft(editor, refs);
	const { toTemplateFile } = await import("../save");
	return toTemplateFile({ content: draft.content, id: "x", name, group: "titles", fields: [], timing: draft.timing, frame: draft.frame });
};

test("what keeps clips from being a template is said by name, and the dialog stays closed", async () => {
	const { editor, refs, clip } = editorWith(0);
	const said = spyOn(toast, "error").mockReturnValue("");
	const video = every(editor.scenes.getActiveScene().tracks).find(({ type }) => type === "video");
	await requestSaveTemplate({ editor, clips: refs, t: en });
	expect([said.mock.calls.length, useSaveTemplateRequest.getState().draft?.clips]).toEqual([0, refs]);
	useSaveTemplateRequest.setState({ draft: null });
	if (!video) throw new Error("the fixture has a video");
	const track = [...editor.scenes.getActiveScene().tracks.overlay, editor.scenes.getActiveScene().tracks.main].find(({ elements }) => elements.some(({ id }) => id === video.id))!;
	await requestSaveTemplate({ editor, clips: [{ trackId: track.id, elementId: video.id }], t: en });
	expect(String(said.mock.calls[0][0])).toContain(`“${video.name}” is a video, a sound, a 3D model or an animation file.`);
	expect(useSaveTemplateRequest.getState().draft).toBeNull();
	expect(clip().type).toBe("compound");
});

test("the person's own come first in the panel, under their kind and Mine; a deleted one can be brought back", async () => {
	previewEditor();
	server.set("opener", { ...(await fileWith("Opener")), id: "opener" });
	await show(<TemplatesView />);
	const cards = () => all("[data-template-card]").map((card) => card.dataset.templateCard);
	const choose = async (label: string) => fire(all("[role='radio']").find((button) => button.textContent === label)!, "click");
	expect(cards()).toEqual(["opener", ...BUILT_IN_TEMPLATES.map(({ id }) => id)]);
	// Without pictures its card shows its name.
	expect(all("[data-template-card='opener']")[0].textContent).toContain("Opener");
	await choose("Mine");
	expect(cards()).toEqual(["opener"]);
	await choose("Cards");
	expect(cards()).not.toContain("opener");
	await choose("Mine");
	const told = spyOn(toast, "success").mockReturnValue("");
	await act(async () => { await deleteTemplate(useOwnTemplates.getState().templates![0], en); });
	expect([cards(), all("[role='status']").map(({ textContent }) => textContent)]).toEqual([[], [en("template.mineEmpty")]]);
	const { action } = told.mock.calls[0][1] as unknown as { action: { onClick: () => void } };
	await act(async () => { action.onClick(); await new Promise((resolve) => setTimeout(resolve, 5)); });
	expect(cards()).toEqual(["opener"]);
});

test("those of a pack are listed with its name, and cannot be renamed or deleted", async () => {
	previewEditor();
	const heads = [headOf("opener", await fileWith("Opener")), { ...headOf("house:opener", await fileWith("Opener")), pack: "House style" }];
	await show(<TemplatesView />);
	const cards = () => all("[data-template-card]").slice(0, 2).map((card) => [card.dataset.templateCard, card.textContent.includes("House style"), card.querySelectorAll("[aria-haspopup=menu]").length]);
	await act(async () => useOwnTemplates.setState({ templates: heads }));
	expect(cards()).toEqual([["opener", false, 1], ["house:opener", true, 0]]);
	const mine = all("[role='radio']").find((button) => button.textContent === "Mine")!;
	await fire(mine, "click");
	expect(cards()).toEqual([["opener", false, 1]]);
	// With only a pack's, Mine says how to make one.
	await act(async () => useOwnTemplates.setState({ templates: heads.slice(1) }));
	expect([cards(), all("[role='status']").map(({ textContent }) => textContent)]).toEqual([[], [en("template.mineEmpty")]]);
});

test("template files are added by dropping them on the panel or choosing them: each is said, then Mine shows them", async () => {
	const opener = { ...(await fileWith("Opener")), id: "opener" };
	const { editor } = previewEditor();
	const missing = spyOn(fonts, "unavailableFonts");
	const [good, bad] = [spyOn(toast, "success").mockReturnValue(""), spyOn(toast, "error").mockReturnValue("")];
	const given = (content: unknown, name: string) => new File([typeof content === "string" ? content : JSON.stringify(content)], name);
	await show(<TemplatesView />);
	const panel = all("[data-template-add-file]")[0].closest(".relative.h-full")!;
	const drag = (type: string, files: File[], types = ["Files"]) => act(async () => {
		const event = new dom.Event(type, { bubbles: true, cancelable: true });
		Object.assign(event, { dataTransfer: { types, files } });
		panel.dispatchEvent(event as never);
		await new Promise((resolve) => setTimeout(resolve, 10));
	});
	// What is dragged inside the editor is no file.
	await drag("dragover", [], ["text/plain"]);
	expect(all("[data-template-drop]")).toHaveLength(0);
	editor.timeline.dragSource.begin({ dataTransfer: { setData: () => {}, effectAllowed: "" } as never, dragData: { type: "template", id: "x", name: "x", duration: 1 } as never });
	await drag("dragover", []);
	expect(all("[data-template-drop]")).toHaveLength(0);
	editor.timeline.dragSource.end();
	await drag("dragover", []);
	expect(all("[data-template-drop]")[0].textContent).toBe("Add template file");
	missing.mockResolvedValue(["House Sans"]);
	await drag("drop", [given("a photo", "photo.png"), given(opener, "opener.bopcut-template.json")]);
	expect([all("[data-template-drop]").length, [...server.keys()]]).toEqual([0, ["opener"]]);
	expect(bad.mock.calls.map(([text]) => text)).toEqual(["photo.png cannot be opened: it is not a bopcut template"]);
	expect(good.mock.calls).toEqual([["“Opener” added. Find it under Mine.", { description: "The font House Sans is not available. Another font is used." }]]);
	expect(all("[data-template-card]").map((card) => card.dataset.templateCard)).toEqual(["opener"]);

	missing.mockResolvedValue([]);
	const input = all("[data-template-files]")[0] as HTMLInputElement;
	Object.defineProperty(input, "files", { configurable: true, value: [given(opener, "opener.json")] });
	await act(async () => { input.dispatchEvent(new dom.Event("change", { bubbles: true }) as never); await new Promise((resolve) => setTimeout(resolve, 10)); });
	expect(good.mock.calls[1]).toEqual(["You have “Opener” already", { description: undefined }]);
	expect(server.size).toBe(1);
	// Dropped while another one is being added: it waits for its turn.
	const [second, third] = [await fileWith("Second"), await fileWith("Third")].map((file, index) => given({ ...file, id: `later-${index}` }, `later-${index}.json`));
	panel.dispatchEvent(Object.assign(new dom.Event("drop", { bubbles: true, cancelable: true }), { dataTransfer: { types: ["Files"], files: [second] } }) as never);
	await drag("drop", [third]);
	await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
	expect([...server.keys()]).toEqual(["opener", "later-0", "later-1"]);
});

test("a template set in a font that is not here says so when it is placed", async () => {
	server.set("opener", { ...(await fileWith("Opener")), id: "opener" });
	const { editor } = previewEditor();
	const said = spyOn(toast, "info").mockReturnValue("");
	const missing = spyOn(fonts, "unavailableFonts").mockResolvedValue(["House Sans"]);
	const place = async (start: number) => {
		await placeTemplate({ editor, id: "opener", locale: "en", startTime: t(start) });
		await new Promise((resolve) => setTimeout(resolve, 1));
	};
	await place(0);
	expect(said.mock.calls).toEqual([["The font House Sans is not available. Another font is used."]]);
	missing.mockResolvedValue([]);
	await place(9);
	expect(said.mock.calls).toHaveLength(1);
});

/** A picture in Media, left half clear or not, drawn as a PNG. */
const mediaPicture = (id: string, width: number, height: number, clear = false): MediaAsset => {
	const canvas = createCanvas(width, height), context = canvas.getContext("2d");
	context.fillStyle = "#C81D34";
	context.fillRect(0, 0, clear ? width / 2 : width, height);
	return { id, name: `${id}.png`, type: "image", file: new File([new Uint8Array(canvas.toBuffer("image/png"))], `${id}.png`, { type: "image/png" }), url: `blob:${id}`, width, height };
};
/** A project with a logo and a photo in Media, and a template on the timeline that was made with the logo. */
async function withLogo() {
	const { editor } = previewEditor();
	const canvas = Object.getOwnPropertyDescriptor(globalThis, "OffscreenCanvas");
	Object.defineProperty(globalThis, "OffscreenCanvas", { configurable: true, writable: true, value: Canvas });
	editor.media.setAssets({ assets: [mediaPicture("logo", 40, 20, true), mediaPicture("photo", 30, 40), { ...mediaPicture("hat", 4, 4), file: new File([], "hat.glb") }] });
	editor.media.markProjectMediaLoaded({ projectId: editor.project.getActive().metadata.id });
	editor.timeline.insertElement({ element: { type: "image", name: "logo.png", mediaId: "logo", startTime: t(20), duration: t(4), trimStart: t(0), trimEnd: t(0), params: {} } as never, placement: { mode: "newTrack" } } as never);
	const track = editor.scenes.getActiveScene().tracks.overlay.find(({ elements }) => elements.some(({ name }) => name === "logo.png"))!;
	await act(async () => saveAs(editor, [{ trackId: track.id, elementId: track.elements[0].id }], "Logo"));
	if (canvas) Object.defineProperty(globalThis, "OffscreenCanvas", canvas);
	else Reflect.deleteProperty(globalThis, "OffscreenCanvas");
	const contents = () => editor.scenes.getScenes().filter(({ template }) => template);
	const picture = (index = 0, scenes = contents()) => every(scenes[index].tracks)[0] as ImageElement;
	const clips = () => [...editor.scenes.getActiveScene().tracks.overlay].flatMap((layer) => (layer.elements as TimelineElement[]).flatMap((element) => (element.type === "compound" ? [{ trackId: layer.id, elementId: element.id, element }] : [])));
	return { editor, contents, picture, clips };
}

test("a design with a logo is saved with it, in a box of its shape, and looks the same", async () => {
	const { picture, contents } = await withLogo();
	const file = server.get("logo")!;
	expect([file.fields, Object.values(file.pictures!).map(({ name, type }) => [name, type])]).toEqual([[{ id: "picture", name: "picture", set: [{ element: "picture", param: "mediaId" }] }], [["logo.png", "image/png"]]]);
	// The clip on the timeline shows the project's own picture still.
	expect([picture().mediaId, picture().params["box.shape"], picture().params["box.fit"], contents()[0].template!.fields[0].id]).toEqual(["logo", 2, "contain", "picture"]);
});

test("the Template tab: another picture is imported into the field, shown whole or covering its box, and taken off", async () => {
	const { editor, picture, clips } = await withLogo();
	const [{ trackId, element }] = clips();
	await show(<TemplateTab element={element as CompoundElement} trackId={trackId} />);
	const trigger = () => all("[data-asset-trigger]")[0];
	expect([trigger().getAttribute("aria-label"), trigger().querySelector("img")?.getAttribute("src")]).toEqual(["picture: logo.png", "blob:logo"]);
	const option = (name: string) => all("[data-template-fields] [role='radio']").find(({ textContent }) => textContent === name)!;
	expect([option("Fit").getAttribute("aria-checked"), option("Fill").getAttribute("aria-checked")]).toEqual(["true", "false"]);
	await fire(option("Fill"), "click");
	expect(picture().params["box.fit"]).toBe("cover");
	// Pressed again it stays: one of the two is always on.
	await fire(option("Fill"), "click");
	expect([picture().params["box.fit"], option("Fill").getAttribute("aria-checked")]).toEqual(["cover", "true"]);

	const session = { projectId: editor.project.getActive().metadata.id, signal: new AbortController().signal };
	spyOn(editor.media, "startImport").mockReturnValue(session);
	spyOn(editor.media, "persistBinChange").mockResolvedValue(undefined);
	const imported = spyOn(editor.media, "importFile").mockImplementation(async ({ file, namesProject }) => {
		expect(namesProject).toBe(false);
		const added = { ...mediaPicture("new", 50, 10), name: file.name };
		editor.media.setAssets({ assets: [...editor.media.getAssets(), added] });
		return added;
	});
	const pick = async (file: File) => {
		const input = all("[data-asset-field] input[type=file]")[0] as HTMLInputElement;
		Object.defineProperty(input, "files", { configurable: true, value: [file] });
		await act(async () => { input.dispatchEvent(new dom.Event("change", { bubbles: true }) as never); await new Promise((resolve) => setTimeout(resolve, 5)); });
	};
	const said = spyOn(toast, "error").mockReturnValue("");
	// None of these is a still picture.
	await pick(new File(["x"], "hat.glb"));
	await pick(new File(["x"], "dance.gif", { type: "image/gif" }));
	await pick(new File(["x"], "mark.svg", { type: "image/svg+xml" }));
	expect([said.mock.calls.map(([text]) => text), imported.mock.calls.length, picture().mediaId]).toEqual([["hat.glb is not a still picture (PNG, JPEG, WebP or AVIF).", "dance.gif is not a still picture (PNG, JPEG, WebP or AVIF).", "mark.svg is not a still picture (PNG, JPEG, WebP or AVIF)."], 0, "logo"]);
	await pick(new File(["x"], "wide.png", { type: "image/png" }));
	expect([picture().mediaId, trigger().getAttribute("aria-label"), picture().params["box.shape"]]).toEqual(["new", "picture: wide.png", 2]);
	// The picture and its import are one step.
	await act(async () => editor.command.undo());
	expect([picture().mediaId, editor.media.getAssets().some(({ id }) => id === "new")]).toEqual(["logo", false]);

	await fire(all("[aria-label='Take the picture off']")[0], "click");
	expect([picture().mediaId, picture().hidden, trigger().textContent, option("Fit")]).toEqual(["", true, "Choose a picture", undefined] as never);
	await act(async () => editor.command.undo());
	expect([picture().mediaId, !!picture().hidden]).toEqual(["logo", false]);
});

test("a picture that is not in the project any more is said to be missing; a 3D model is not one to choose", async () => {
	const { editor, clips } = await withLogo();
	const [{ trackId, element }] = clips();
	await act(async () => editor.media.setAssets({ assets: editor.media.getAssets().filter(({ id }) => id !== "logo") }));
	await show(<TemplateTab element={element as CompoundElement} trackId={trackId} />);
	expect(all("[data-asset-problem]")[0].textContent).toContain("The chosen picture is missing from the project.");
	// Saved meanwhile: it can also be one that is still loading.
	const [missing, waiting] = [spyOn(toast, "error").mockReturnValue(""), spyOn(toast, "info").mockReturnValue("")];
	const loaded = spyOn(editor.media, "isProjectMediaLoaded").mockReturnValue(false);
	const save = () => act(async () => requestSaveTemplate({ editor, clips: [{ trackId, elementId: element.id }], t: createTranslator("en") }));
	await save();
	expect([waiting.mock.calls, missing.mock.calls]).toEqual([[["The project's media is still loading. Try again in a moment."]], []]);
	loaded.mockReturnValue(true);
	await save();
	expect(missing.mock.calls[0][0]).toContain("is missing");
	await act(async () => editor.media.setAssets({ assets: editor.media.getAssets().filter(({ id }) => id === "hat") }));
	expect(all("[data-asset-trigger]")).toHaveLength(0);
});

test("several templates with another picture each: Mixed, and what is chosen or taken off goes for all of them", async () => {
	const { editor, picture, clips, contents } = await withLogo();
	await act(async () => { await placeTemplate({ editor, id: "logo", locale: "en", startTime: t(30) }); });
	expect(contents()).toHaveLength(2);
	const second = contents()[1];
	await act(async () => editor.timeline.changeTemplates({ sceneIds: [second.id], change: (content) => fillByPerson(content, { picture: "photo" }) }));
	await show(<MultiTemplateSection refs={clips()} />);
	expect(all("[data-asset-trigger]")[0].textContent).toBe("Mixed");
	await fire(all("[aria-label='Take the picture off']")[0], "click");
	expect([picture(0).mediaId, picture(1).mediaId]).toEqual(["", ""]);
	await act(async () => editor.command.undo());
	expect([picture(0).mediaId, picture(1).mediaId]).toEqual(["logo", "photo"]);
});
