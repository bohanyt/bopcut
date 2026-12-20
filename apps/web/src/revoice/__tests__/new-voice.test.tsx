import { afterAll, afterEach, beforeAll, beforeEach, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import { scriptLines } from "@/agent/script-lines";
import type { SourceWord } from "@/media/words";
import type { TextElement, TimelineElement, TScene } from "@/timeline";
import { allElements, allTracks, rect, t, text } from "@/timeline/__tests__/compound-fixtures";
import { LINE, project, say, voiceClip } from "./voice-fixtures";

// The Radix dialog does not render in happy-dom: a plain stand-in shows its content while open.
const realDialog = { ...(await import("@/components/ui/dialog")) };
const plain = ({ children, className }: { children?: ReactNode; className?: string }) => <div className={className}>{children}</div>;
mock.module("@/components/ui/dialog", () => ({
	...realDialog,
	Dialog: ({ open, children }: { open: boolean; children?: ReactNode }) => (open ? <div>{children}</div> : null),
	DialogBody: plain, DialogContent: plain, DialogHeader: plain, DialogTitle: plain, DialogDescription: plain, DialogFooter: plain,
}));
mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { createTranslator } = await import("@/i18n/translate");
const { useTakeWordsRuns, useTakeWordsStatus } = await import("@/recording/take-words");
const { toast } = await import("sonner");
const { canBeNewVoice, offerNewVoice, useAsNewVoice, useNewVoice, withNewVoice } = await import("../new-voice");
const { NewVoiceCard, VoiceRows } = await import("../components/new-voice-card");
const { WhichVoiceHost } = await import("../components/which-voice-dialog");

const dom = new Window();
const globals = {
	window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, HTMLElement: dom.HTMLElement,
	HTMLInputElement: dom.HTMLInputElement, HTMLButtonElement: dom.HTMLButtonElement, getComputedStyle: dom.getComputedStyle.bind(dom), Event: dom.Event,
	ResizeObserver: class { observe() {} unobserve() {} disconnect() {} }, IS_REACT_ACT_ENVIRONMENT: true,
};
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
const toasts: [kind: string, title: unknown, options: { description?: string; action?: { label: string } } | undefined][] = [];
const real = { error: toast.error, success: toast.success, info: toast.info };
let root: Root | null = null;
beforeAll(() => {
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
});
beforeEach(() => {
	toasts.length = 0;
	for (const kind of ["error", "success", "info"] as const) toast[kind] = ((title: unknown, options: never) => { toasts.push([kind, title, options]); return 0; }) as never;
});
afterEach(async () => {
	if (root) await act(async () => { root?.unmount(); });
	root = null;
	dom.document.body.innerHTML = "";
	Object.assign(toast, real);
	useNewVoice.setState({ done: null, asking: null });
	useTakeWordsRuns.setState({}, true);
});
afterAll(async () => {
	mock.module("@/components/ui/dialog", () => realDialog);
	EditorCore.reset();
	await dom.close();
	for (const [key, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else delete (globalThis as Record<string, unknown>)[key];
	}
});
async function render(node: ReactNode) {
	const { createRoot } = await import("react-dom/client");
	const host = dom.document.createElement("div");
	dom.document.body.append(host);
	root = createRoot(host as never);
	await act(async () => { root!.render(<LocaleProvider initialLocale="en">{node}</LocaleProvider>); });
	return host as unknown as HTMLElement;
}

const T = createTranslator("en");
const slower = say(LINE, { step: 0.6, start: 0.5 });
const other = say(LINE.replace("little shop", "big old bakery"), { step: 0.6, start: 0.5 });
const words: Record<string, SourceWord[] | undefined> = { old: say(LINE), take: slower, other, chat: say("hello everyone welcome to the stream today we play"), mute: undefined };
const label = { ...rect("label", 3, 1) } as unknown as TimelineElement;
const take = (mediaId = "take", start = 0) => ({ ...voiceClip("take", start, 9, mediaId), name: "My take" }) as TimelineElement;
const scenes = (more: Parameters<typeof project>[0] = {}) => [project({ shapes: [label], sounds: [take()], ...more })];
const REF = { trackId: "t-sound", elementId: "take" };

function setup(given: TScene[]) {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	editor.project.setActiveProject({ project: {
		metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) }, scenes: given, currentSceneId: "main",
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000" } },
	} as never });
	editor.scenes.setScenes({ scenes: given, activeSceneId: "main" });
	editor.media.setAssets({ assets: Object.entries(words).map(([id, own]) => ({ id, name: `${id}.wav`, type: "audio" as const, duration: 9, words: own, file: new File(["v"], `${id}.wav`) })) });
	return editor;
}
type Editor = ReturnType<typeof setup>;
async function until(done: () => boolean) {
	for (let i = 0; i < 200 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 5));
}
const all = (editor: Editor) => allElements(allTracks(editor.scenes.getActiveScene().tracks));
const start = (editor: Editor, id: string) => all(editor).find((element) => element.id === id)!.startTime / t(1);
const apply = (editor: Editor, clips = [REF]) => useAsNewVoice({ editor, clips, t: T });

test("a take as recorded goes where the old voice was, the edit follows in one Undo step, and a short word says so", () => {
	const editor = setup(scenes());
	apply(editor);
	const voice = all(editor).filter(({ type }) => type === "audio");
	// Its own name and not the old voice's; its first word is said when the old one's was.
	expect(voice).toHaveLength(1);
	expect(voice[0]).toMatchObject({ name: "My take", mediaId: "take", startTime: 0 });
	expect(voice[0].trimStart / t(1)).toBeCloseTo(0.5, 2);
	expect(start(editor, "label")).toBeCloseTo(3.6, 1);
	expect(editor.command.getUndoLabel()).toBe("history.newVoice");
	expect(editor.selection.getSelectedElements()).toEqual([{ trackId: "t-voice", elementId: voice[0].id }]);
	expect(toasts).toEqual([["success", "New voice is in", { description: "Moved with it: 1 clips." }]]);
	expect(useNewVoice.getState().done).toBeNull();
	editor.command.undo();
	expect(all(editor).map(({ id }) => id).sort()).toEqual(["label", "take", "voice"]);
	expect(start(editor, "label")).toBe(3);
});

test("a take the person cut stays as they have it, and one recorded past the end is brought to the old voice", () => {
	const cut = (id: string, at: number, from: number, length: number) => ({ ...take("take", at), id, trimStart: t(from), duration: t(length), trimEnd: t(9 - from - length) }) as TimelineElement;
	const ids = new Set(["one", "two"]), wordsOf = (id: string) => words[id], old = { clips: [voiceClip("voice", 0, 6)], track: "Voice", share: 1 }, fps = { numerator: 30, denominator: 1 };
	const run = (at: number, voice = project({}).tracks.audio[0]) => {
		const given = scenes({ sounds: [cut("one", at, 0.4, 3.1), cut("two", at + 3.1, 3.5, 4.5)] });
		given[0].tracks.audio[0] = voice;
		return withNewVoice({ scenes: given, sceneId: "main", ids, old, wordsOf, fps }).scenes[0];
	};
	const there = run(0);
	expect(there.tracks.audio.map(({ name, elements }) => [name, elements.map(({ id, startTime }) => [id, startTime / t(1)])])).toEqual([["Voice", []], ["Sound", [["one", 0], ["two", 3.1]]], ["Music", []]]);
	const far = run(30);
	expect(far.tracks.audio[0].elements.map(({ id, startTime }) => [id, Math.round(startTime / t(0.1)) / 10])).toEqual([["one", 0], ["two", 3.1]]);
	expect(far.tracks.audio[1].elements).toEqual([]);
	expect(far.tracks.overlay[1].elements[0].startTime / t(1)).toBeCloseTo(3.7, 1);
	// Muted to hear only the new one: that is not put where nothing is heard.
	const muted = run(30, { ...project({}).tracks.audio[0], muted: true } as never);
	expect(muted.tracks.audio.map(({ elements }) => elements.length)).toEqual([0, 2, 0]);
});

test("what is worth a look is listed above the timeline, goes there, and goes with Undo", async () => {
	const caption = (id: string, at: number, line: string) => ({ ...text(id, at, 1), caption: { words: say(line) }, captionOf: "voice" }) as unknown as TextElement;
	const editor = setup(scenes({ sounds: [take("other")], texts: [caption("gone", 3.5, "little shop")] }));
	const host = await render(<NewVoiceCard />);
	await act(async () => { apply(editor); });
	const done = useNewVoice.getState().done!;
	expect(done.rows).toMatchObject([{ kind: "passage", was: "little shop", now: "big old bakery" }]);
	expect(toasts).toEqual([]);
	expect(host.querySelector("[role=status]")!.textContent).toBe(host.querySelector("[data-new-voice-card] span")!.textContent!);
	expect(host.textContent).toContain("1 place to check");
	await act(async () => { root!.render(<LocaleProvider initialLocale="en"><NewVoiceCard /><VoiceRows voice={done} /></LocaleProvider>); });
	const row = [...host.querySelectorAll("li button")][0] as HTMLButtonElement;
	expect(row.textContent).toBe("0:03Said differently: “little shop” → “big old bakery”");
	await act(async () => { row.click(); });
	expect(editor.playback.getCurrentTime() / t(1)).toBeCloseTo(done.rows[0].start, 1);
	await act(async () => { (host.querySelector("[data-draft-card-undo]") as HTMLButtonElement).click(); });
	expect(host.querySelector("[data-new-voice-card]")).toBeNull();
	expect(all(editor).some(({ id }) => id === "voice")).toBe(true);
});

test("with two voices that say it, the person says which", async () => {
	const editor = setup(scenes({ music: [{ ...voiceClip("again", 0, 6, "old"), name: "Second" } as TimelineElement] }));
	const host = await render(<WhichVoiceHost />);
	await act(async () => { apply(editor); });
	expect(editor.command.canUndo()).toBe(false);
	expect([...host.querySelectorAll("label")].map(({ textContent }) => textContent)).toEqual(["voice · Voice · 0:00", "Second · Music · 0:00"]);
	await act(async () => { (host.querySelectorAll("[role=radio]")[1] as HTMLButtonElement).click(); });
	await act(async () => { host.querySelector("form")!.dispatchEvent(new dom.Event("submit", { bubbles: true, cancelable: true }) as never); });
	expect(useNewVoice.getState().asking).toBeNull();
	expect(all(editor).filter(({ type }) => type === "audio").map(({ name }) => name).sort()).toEqual(["My take", "voice"]);
});

test("what cannot be done is said in plain words, and changes nothing", async () => {
	const said = async (given: TScene[], clips = [REF]) => {
		toasts.length = 0;
		const editor = setup(given), before = editor.scenes.getScenes();
		apply(editor, clips);
		await new Promise((resolve) => setTimeout(resolve, 5));
		expect(editor.scenes.getScenes()).toBe(before);
		return toasts.map(([kind, title]) => `${kind}: ${title}`);
	};
	expect(await said(scenes({ sounds: [take("chat")] }))).toEqual(["error: No other voice here says these words"]);
	expect(await said(scenes({ sounds: [take("mute")] }))).toEqual(["error: mute.wav has no words yet"]);
	useTakeWordsRuns.setState({ take: { name: "take", projectId: "p", waiting: false } }, true);
	expect(await said(scenes())).toEqual(["info: Still getting the words of take.wav. Try again in a moment."]);
	useTakeWordsRuns.setState({}, true);
	expect(await said(scenes({ shapes: [{ ...label, name: "Logo", locked: true } as TimelineElement] }))).toEqual(["error: Logo is locked and would have to move. Unlock it first."]);
	expect(await said(scenes({ voice: [{ ...voiceClip("voice", 0, 6), locked: true } as TimelineElement] }))).toEqual(["error: voice is locked and would have to move. Unlock it first."]);
});

test("takes read from the script need no words of their own: the script has them, and the person is told", async () => {
	const fetched = globalThis.fetch;
	globalThis.fetch = (async () => Response.json({ text: `A01. ${LINE}` })) as never;
	const named = (editor: Editor, names: Record<string, string>) => editor.media.setAssets({ assets: editor.media.getAssets().map((asset) => ({ ...asset, name: names[asset.id] ?? asset.name })) });
	const planned = { ...text("caption", 0, 6), caption: { words: say(LINE).map((word) => ({ ...word, approximate: true })), approximate: true } } as unknown as TextElement;
	// No service could hear it.
	useTakeWordsStatus.setState({ mute: "failed" }, true);
	try {
		// Pictures and a caption made from the script, before there was a voice.
		const editor = setup(scenes({ voice: [], sounds: [take("mute")], texts: [planned] }));
		named(editor, { mute: "Voice 1 · A01" });
		expect(canBeNewVoice({ editor, tracks: editor.scenes.getActiveScene().tracks, clips: all(editor).filter(({ id }) => id === "take") })).toBe(true);
		apply(editor);
		await until(() => toasts.length > 0);
		expect(toasts).toEqual([["success", "New voice is in", { description: "Moved with it: 1 clips. When each word is said is a guess from the script." }]]);
		// Read over the whole 9 s: what was shown at the middle of the line still is.
		expect(start(editor, "label")).toBeGreaterThan(4);
		expect(all(editor).find(({ id }) => id === "caption")).toMatchObject({ caption: { approximate: true } });
		// The old take has no words of its own either. A caption of heard words is no guess any more.
		toasts.length = 0;
		const again = setup(scenes({ voice: [voiceClip("voice", 0, 6, "mute")], texts: [planned] }));
		named(again, { mute: "Voice 1 · A01", take: "Voice 2 · A01" });
		apply(again);
		await until(() => toasts.length > 0);
		expect(toasts).toMatchObject([["success", "New voice is in", {}]]);
		expect(toasts[0][2]!.description).not.toContain("guess");
		// The script does not have that line any more.
		toasts.length = 0;
		const gone = setup(scenes({ sounds: [take("mute")] }));
		named(gone, { mute: "Voice 1 · A07" });
		apply(gone);
		await until(() => toasts.length > 0);
		expect(toasts.map(([kind, title]) => `${kind}: ${title}`)).toEqual(["error: Voice 1 · A07 has no words yet"]);
	} finally {
		globalThis.fetch = fetched;
		useTakeWordsStatus.setState({}, true);
	}
});

test("once the script is recorded, the edit is offered to follow: the takes just kept, and those of its other lines", () => {
	const half = LINE.length / 2, [first, second] = [LINE.slice(0, LINE.indexOf(" ", half)), LINE.slice(LINE.indexOf(" ", half) + 1)];
	const planned = { ...text("caption", 0, 6), caption: { words: say(LINE) } } as unknown as TextElement;
	const open = (more: Parameters<typeof scenes>[0] = {}, kept = ["two"], script = scriptLines("A01. One.\nA02. Two.")) => {
		toasts.length = 0;
		const editor = setup(scenes({ voice: [], texts: [planned], sounds: [take("one", 0), take("two", 9)].map((clip) => ({ ...clip, id: (clip as { mediaId: string }).mediaId })), ...more }));
		const own: Record<string, string> = { one: first, two: second };
		editor.media.setAssets({ assets: ["one", "two", "before"].map((id, i) => ({ id, name: `Voice ${i + 1} · ${id === "one" ? "A01" : "A02"}`, type: "audio" as const, duration: 9, words: say(own[id] ?? second, { step: 0.6, start: 0.5 }), file: new File(["v"], `${id}.wav`) })) });
		for (const id of kept) editor.voiceOver.kept.add(id);
		offerNewVoice({ editor, script, last: true, t: T });
		return editor;
	};
	const editor = open();
	expect(toasts).toMatchObject([["info", "The whole script is recorded. Pictures and captions are still where they were.", { action: { label: "Follow the recording" } }]]);
	// The first line was recorded another day.
	(toasts[0][2]!.action as unknown as { onClick: () => void }).onClick();
	const voice = all(editor).filter(({ type }) => type === "audio");
	expect(voice.map((clip) => (clip as { mediaId: string }).mediaId)).toEqual(["one", "two"]);
	expect(voice[1].startTime / t(1)).toBeLessThan(6);
	expect(start(editor, "label")).toBeGreaterThan(3);
	// The same line recorded before, beside them, is an old voice and not one of the takes.
	const sounds = ["one", "two", "before"].map((id, i) => ({ ...take(id, i * 9), id }) as TimelineElement);
	const again = open({ sounds });
	(toasts[0][2]!.action as unknown as { onClick: () => void }).onClick();
	expect(all(again).filter(({ type }) => type === "audio").map((clip) => (clip as { mediaId: string }).mediaId)).toEqual(["one", "two"]);
	// Two takes of the first line from before: the person says which.
	open({ sounds: ["one", "two", "one"].map((id, i) => ({ ...take(id, i * 9), id: `${id}${i || ""}` }) as TimelineElement) }, ["two1"]);
	expect(toasts).toEqual([]);
	// Nothing was made before the voice, or nothing was recorded.
	open({ texts: [] });
	expect(toasts).toEqual([]);
	open({}, []);
	expect(toasts).toEqual([]);
	// A line is still to be recorded.
	open({}, ["one", "two"], scriptLines("A01. One.\nA02. Two.\nA03. Three."));
	expect(toasts).toEqual([]);
	// Without codes, the last line is the end.
	open({}, ["one", "two"], scriptLines("One.\nTwo."));
	expect(toasts).toHaveLength(1);
});

test("the menu offers it for sounds that can be a voice, where there is another one", () => {
	const offered = (given: TScene[], ...ids: string[]) => {
		const editor = setup(given), { tracks } = editor.scenes.getActiveScene();
		return canBeNewVoice({ editor, tracks, clips: all(editor).filter(({ id }) => ids.includes(id)) });
	};
	expect(offered(scenes(), "take")).toBe(true);
	// Its words may still come.
	expect(offered(scenes({ sounds: [take("mute")] }), "take")).toBe(true);
	expect(offered(scenes({ sounds: [voiceClip("pop", 0, 1, "mute")] }), "pop")).toBe(false);
	expect(offered(scenes(), "label")).toBe(false);
	expect(offered(scenes(), "take", "label")).toBe(false);
	expect(offered(scenes({ voice: [] }), "take")).toBe(false);
});
