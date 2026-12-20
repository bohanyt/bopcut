import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { MediaTime } from "@/wasm";
import { mediaTimeFromSeconds, mediaTimeToSeconds } from "@/wasm";
import type { TScene, TimelineElement, TimelineTrack } from "@/timeline";
import { fixture, t, text } from "@/timeline/__tests__/compound-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {},
	initializeGpuRenderer: async () => {},
	isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { AgentDraftCommand } = await import("./draft-command");
const { changedClips, dismissAppliedDraft, keepSessionOf, placesOn, SESSION_DRAFTS, showAppliedDraft, useAppliedDraft } = await import("./applied-draft");
const { useVersionsDialog } = await import("@/project/versions-dialog-state");
const { SessionDrafts } = await import("./components/session-drafts");
const { aiDialogView } = await import("./components/ai-indicator");
const { playChanges, playStretches } = await import("./play-changes");
const { dismissWhileAway, useWhileAway } = await import("./while-away");
const { AppliedDraftCard, ChangeList, changeText, shownValue } = await import("./components/applied-draft-card");
const { readableRows } = await import("./components/setting-change-text");
const { createTranslator } = await import("@/i18n/translate");

/** The fixture after a draft: the title moved from 2 s to 4 s, the box deleted, a caption added at 8 s. */
function drafted(before: TScene[]): TScene[] {
	return before.map((scene) => {
		if (scene.id !== "main") return scene;
		const [titles, shapes] = scene.tracks.overlay;
		return {
			...scene,
			tracks: {
				...scene.tracks,
				overlay: [
					{ ...titles, elements: [{ ...titles.elements[0], startTime: t(4) } as TimelineElement, text("said", 8, 1)] },
					{ ...shapes, elements: [] },
				],
			},
		} as TScene;
	});
}

const draftOf = (before: TScene[], after: TScene[], command = new AgentDraftCommand({ before, after, selection: [] })) => ({
	projectId: "p1", label: "Tighter intro", applied: 3, failed: 0, rootSceneId: "main", elsewhere: null,
	before, after, cuts: [], ripple: false, mediaName: new Map<string, string>(), command,
});

describe("what a draft changed", () => {
	test("clip by clip: added, deleted, and each field changed from → to", () => {
		const before = fixture();
		const clips = changedClips({ before, after: drafted(before), mediaName: new Map() });
		const byName = new Map(clips.map((clip) => [clip.name, clip]));
		expect(byName.get("box")?.kind).toBe("delete");
		expect(byName.get("said")?.kind).toBe("add");
		expect(byName.get("title")).toMatchObject({ kind: "set", track: "Text", rows: [{ field: "startTime", from: 2, to: 4 }] });
		expect(clips).toHaveLength(3);
	});

	test("where each one is on the open timeline: now, or where a deleted one was", () => {
		const before = fixture();
		const after = drafted(before);
		const clips = changedClips({ before, after, mediaName: new Map() });
		const places = placesOn({ sceneId: "main", scenes: after, before, mediaName: new Map(), clips });
		const at = (name: string) => places.get(clips.find((clip) => clip.name === name)!.key);
		expect(at("title")).toEqual({ start: 4, end: 7 });
		expect(at("box")).toEqual({ start: 1, end: 5 });
		expect(at("said")).toEqual({ start: 8, end: 9 });
		// On a timeline that does not hold them, they have no place.
		expect(placesOn({ sceneId: "elsewhere", scenes: after, before, mediaName: new Map(), clips }).size).toBe(0);
	});

	/** What the list says when `changes` are made to a clip of the fixture. */
	const said = (id: string, changes: Record<string, unknown>, base: Record<string, unknown> = {}) => {
		const scenesWith = (extra: Record<string, unknown>) => fixture().map((scene) => {
			const withClip = (track: TimelineTrack) => ({
				...track,
				elements: track.elements.map((element) => (element.id === id ? { ...element, ...extra, params: { ...element.params, ...(extra.params as object) } } : element)),
			}) as never;
			return { ...scene, tracks: { overlay: scene.tracks.overlay.map(withClip), main: withClip(scene.tracks.main), audio: scene.tracks.audio.map(withClip) } };
		});
		const translate = createTranslator("en");
		return changedClips({ before: scenesWith(base), after: scenesWith({ ...base, ...changes, params: { ...(base.params as object), ...(changes.params as object) } }), mediaName: new Map() })
			.flatMap(({ rows, element }) => readableRows(rows, element).map((row) => changeText(row, element, translate, new Map())));
	};

	test("a setting by its panel's name, its value as the field shows it, and its default when it was never set", () => {
		expect(said("bg", { params: { "transform.positionX": 120.456, "transform.scaleX": 1.5, opacity: 0.5, blendMode: "multiply", muted: true } }).sort())
			.toEqual(["Blend Mode: Normal → Multiply", "Muted: Off → On", "Opacity: 100% → 50%", "Position X: 0 → 120.46", "Scale X: 100% → 150%"]);
		expect(said("title", { params: { content: "Halo semua", color: "#ff0000", fontSize: 20 } }, { params: { content: "", color: "#ffffff", fontSize: 15 } }).sort())
			.toEqual(["Color: #ffffff → #ff0000", "Content: — → “Halo semua”", "Font Size: 15 → 20"]);
		// A shape's own setting, and one that no panel knows.
		expect(said("box", { params: { fill: "#00ff00", somethingNew: 2 } }, { params: { fill: "#ffffff" } })).toEqual(["Fill: #ffffff → #00ff00", "somethingNew: — → 2"]);
	});

	test("a size kept in proportion is one line, and a setting only written down at its default is none", () => {
		expect(said("bg", { params: { "transform.scaleX": 0.8, "transform.scaleY": 0.8, "transform.positionY": 0, volume: 0 } })).toEqual(["Scale: 100% → 80%"]);
	});

	test("an animation by its name, and keyframes by their property and how many there are", () => {
		expect(said("title", { params: { "animation.in": "pop", "animation.inDuration": 0.5 } })).toEqual(["In: None → Pop", "In length: — → 0.5 s"]);
		const keyed = (count: number) => ({ keys: Array.from({ length: count }, (_, i) => ({ id: `k${i}`, time: t(i), value: i })) });
		expect(said("bg", { animations: { opacity: keyed(3) } }, { animations: { opacity: keyed(2) } })).toEqual(["Keyframes: Opacity: 2 → 3"]);
		expect(said("box", { animations: { "params.cornerRadius": keyed(2) } })).toEqual(["Keyframes: Corner radius: 0 → 2"]);
	});

	test("values read as the list shows them", () => {
		expect(shownValue("startTime", 2.345)).toBe("2.35 s");
		expect(shownValue("volume", -6)).toBe("-6");
		expect(shownValue("content", "Halo semua")).toBe("“Halo semua”");
		expect(shownValue("content", "x".repeat(40))).toBe(`“${"x".repeat(31)}…”`);
		expect(shownValue("caption", { words: [] })).toBe("…");
		expect(shownValue("name", null)).toBe("—");
	});
});

describe("play changes", () => {
	test("each place from a second before, a long one cut short, close ones joined", () => {
		expect(playStretches([{ start: 0.5, end: 1 }, { start: 10, end: 30 }, { start: 2, end: 2.5 }], 40)).toEqual([
			{ start: 0, end: 3 },
			{ start: 9, end: 15.5 },
		]);
		expect(playStretches([{ start: 39, end: 45 }], 40)).toEqual([{ start: 38, end: 40 }]);
	});

	/** A playback that plays when told, and reports its seeks and its state, as the editor's does. */
	function fakePlayback() {
		const updates = new Set<(time: MediaTime) => void>();
		const seeks = new Set<(time: MediaTime) => void>();
		const states = new Set<() => void>();
		const state = { time: 0, playing: false, rate: 1, seeks: [] as number[] };
		const playback = {
			onUpdate: (listener: (time: MediaTime) => void) => { updates.add(listener); return () => updates.delete(listener); },
			onSeek: (listener: (time: MediaTime) => void) => { seeks.add(listener); return () => seeks.delete(listener); },
			subscribeState: (listener: () => void) => { states.add(listener); return () => states.delete(listener); },
			seek: ({ time }: { time: MediaTime }) => {
				state.time = mediaTimeToSeconds({ time });
				state.seeks.push(state.time);
				for (const listener of seeks) listener(time);
			},
			play: () => { state.playing = true; for (const listener of states) listener(); },
			pause: () => { state.playing = false; for (const listener of states) listener(); },
			getIsPlaying: () => state.playing,
			getRate: () => state.rate,
			setRate: (rate: number) => { state.rate = rate; for (const listener of states) listener(); },
			// Where the sound is, which goes on in a hidden tab while the playhead's updates wait for a frame.
			getPlaybackTime: () => state.time,
		};
		const tick = (seconds: number) => {
			state.time = seconds;
			for (const listener of [...updates]) listener(mediaTimeFromSeconds({ seconds }));
		};
		return { editor: { playback } as never, state, tick, listening: () => updates.size + seeks.size + states.size };
	}

	test("jumps from one place to the next and pauses after the last", () => {
		const { editor, state, tick, listening } = fakePlayback();
		let ended = 0;
		playChanges(editor, [{ start: 1, end: 3 }, { start: 9, end: 12 }], () => ended++);
		expect(state).toMatchObject({ playing: true, seeks: [1] });
		tick(2);
		expect(state.seeks).toEqual([1]);
		tick(3);
		expect(state.seeks).toEqual([1, 9]);
		tick(12);
		expect(state.playing).toBe(false);
		expect(ended).toBe(1);
		expect(listening()).toBe(0);
	});

	test("stops when the person moves the playhead or pauses", () => {
		const moved = fakePlayback();
		let ended = 0;
		playChanges(moved.editor, [{ start: 1, end: 3 }, { start: 9, end: 12 }], () => ended++);
		(moved.editor as { playback: { seek: (at: { time: MediaTime }) => void } }).playback.seek({ time: mediaTimeFromSeconds({ seconds: 20 }) });
		moved.tick(21);
		expect(moved.state.seeks).toEqual([1, 20]);
		expect(ended).toBe(1);
		expect(moved.listening()).toBe(0);

		const paused = fakePlayback();
		playChanges(paused.editor, [{ start: 1, end: 3 }], () => ended++);
		(paused.editor as { playback: { pause: () => void } }).playback.pause();
		expect(ended).toBe(2);
		expect(paused.listening()).toBe(0);
	});

	test("plays forwards after a backwards shuttle, and a backwards shuttle by the person ends it", () => {
		const { editor, state, listening } = fakePlayback();
		// J pressed at the start while paused leaves the rate backwards.
		state.rate = -1;
		let ended = 0;
		playChanges(editor, [{ start: 1, end: 3 }], () => ended++);
		expect(state).toMatchObject({ playing: true, rate: 1 });
		expect(ended).toBe(0);
		(editor as { playback: { setRate: (rate: number) => void } }).playback.setRate(-2);
		expect(ended).toBe(1);
		expect(listening()).toBe(0);
	});

	test("moves on in a hidden tab, where the playhead gets no updates while the sound plays", async () => {
		const { editor, state, listening } = fakePlayback();
		let ended = 0;
		const stop = playChanges(editor, [{ start: 1, end: 1.05 }, { start: 9, end: 9.05 }], () => ended++);
		// The sound went past the first stretch, with no update.
		state.time = 1.2;
		await new Promise((resolve) => setTimeout(resolve, 250));
		expect(state.seeks).toEqual([1, 9]);
		state.time = 9.2;
		await new Promise((resolve) => setTimeout(resolve, 250));
		expect(state.playing).toBe(false);
		expect(ended).toBe(1);
		expect(listening()).toBe(0);
		stop();
		expect(ended).toBe(1);
	});
});

const dom = new Window({ url: "http://localhost:3000/" });
const globals = {
	window: dom,
	document: dom.document,
	navigator: dom.navigator,
	Node: dom.Node,
	HTMLElement: dom.HTMLElement,
	HTMLInputElement: dom.HTMLInputElement,
	IS_REACT_ACT_ENVIRONMENT: true,
};
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let root: Root | null = null;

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
	useAppliedDraft.setState({ draft: null, session: [] });
	dismissWhileAway();
	EditorCore.reset();
});

/** An editor with the fixture open, and a draft applied as the bridge applies one. */
function applyDraft() {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const before = fixture();
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p1", name: "Part 3", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes: before,
			currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as never,
	});
	editor.scenes.setScenes({ scenes: before, activeSceneId: "main" });
	const after = drafted(before);
	const command = new AgentDraftCommand({ before, after, selection: [], openBefore: "main" });
	editor.command.asAgent(() => editor.command.execute({ command }));
	const draft = draftOf(before, after, command);
	showAppliedDraft(draft);
	return { editor, draft, command };
}

async function render(node: React.ReactNode) {
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="en">{node}</LocaleProvider>); });
}
const button = (marker: string) => dom.document.querySelector(`[${marker}]`) as unknown as HTMLButtonElement | null;
const titleOf = (scenes: TScene[]) => scenes.find(({ id }) => id === "main")!.tracks.overlay[0].elements[0].startTime;

describe("the draft card", () => {
	test("says how many changes, politely, and Undo takes the whole draft back", async () => {
		const { editor, command } = applyDraft();
		expect(editor.command.stepState(command)).toBe("last");
		await render(<AppliedDraftCard />);
		const status = dom.document.querySelector("[data-draft-card-status]");
		expect(status?.textContent).toBe("Draft applied: 3 changes");
		expect(status?.getAttribute("aria-live")).toBe("polite");
		expect(dom.document.querySelector("[data-draft-card-label]")?.textContent).toBe("Tighter intro");
		expect(button("data-draft-card-undo")?.disabled).toBe(false);
		await act(async () => { button("data-draft-card-undo")!.click(); });
		expect(titleOf(editor.scenes.getScenes())).toBe(t(2));
		expect(dom.document.querySelector("[data-draft-card]")).toBeNull();
		expect(useAppliedDraft.getState().draft).toBeNull();
	});

	test("after a later edit, Undo is off and says why; undoing that edit turns it back on", async () => {
		const { editor, command } = applyDraft();
		await render(<AppliedDraftCard />);
		await act(async () => {
			editor.timeline.updateElements({ updates: [{ trackId: "t-main", elementId: "bg", patch: { name: "renamed" } }] });
		});
		expect(editor.command.stepState(command)).toBe("earlier");
		expect(button("data-draft-card-undo")?.disabled).toBe(true);
		expect(dom.document.querySelector("[data-draft-card-why]")?.textContent).toBe("The timeline changed after this draft, so it can't be undone in one step.");
		// The timeline from before it is still in Earlier versions.
		await act(async () => { button("data-draft-card-versions")!.click(); });
		expect(useVersionsDialog.getState()).toMatchObject({ open: true, opener: button("data-draft-card-versions") });
		useVersionsDialog.setState({ open: false, opener: null });
		await act(async () => { editor.command.undo(); });
		expect(button("data-draft-card-undo")?.disabled).toBe(false);
		expect(button("data-draft-card-versions")).toBeNull();
		// Undone with Ctrl+Z, the card goes; Redo brings it back.
		await act(async () => { editor.command.undo(); });
		expect(editor.command.stepState(command)).toBe("undone");
		expect(dom.document.querySelector("[data-draft-card]")).toBeNull();
		await act(async () => { editor.command.redo(); });
		expect(dom.document.querySelector("[data-draft-card]")).not.toBeNull();
	});

	test("Play changes plays from before the first change; dismissing the card ends it, playback too", async () => {
		// No screen frames here, as in a hidden tab: the playhead stays put while playing.
		const frames = { requestAnimationFrame: () => 0, cancelAnimationFrame: () => {} };
		Object.assign(globalThis, frames);
		try {
			const { editor } = applyDraft();
			editor.playback.seek({ time: t(6) });
			await render(<AppliedDraftCard />);
			await act(async () => { button("data-draft-card-play")!.click(); });
			expect(editor.playback.getIsPlaying()).toBe(true);
			// The deleted box was at 1 s: a second before it.
			expect(mediaTimeToSeconds({ time: editor.playback.getCurrentTime() })).toBeCloseTo(0, 3);
			expect(button("data-draft-card-play")?.textContent).toBe("Stop");
			await act(async () => { button("data-draft-card-dismiss")!.click(); });
			expect(dom.document.querySelector("[data-draft-card]")).toBeNull();
			expect(editor.playback.getIsPlaying()).toBe(false);
		} finally {
			for (const key of Object.keys(frames)) Reflect.deleteProperty(globalThis, key);
		}
	});

	test("the card never moves the playhead; What changed lists the clips and a row goes there", async () => {
		const { editor, draft } = applyDraft();
		editor.playback.seek({ time: t(0.5) });
		await render(<><AppliedDraftCard /><ChangeList draft={useAppliedDraft.getState().draft ?? { ...draft, id: 0, at: 0 }} /></>);
		expect(mediaTimeToSeconds({ time: editor.playback.getCurrentTime() })).toBeCloseTo(0.5, 3);
		const rows = [...dom.document.querySelectorAll("[data-draft-card-list] li")].map((row) => row.textContent);
		expect(rows).toEqual(["boxGraphic · Deleted", "titleText · ChangedStart: 2 s → 4 s", "saidText · Added"]);
		await act(async () => { (dom.document.querySelectorAll("[data-draft-card-list] button")[1] as unknown as HTMLButtonElement).click(); });
		expect(mediaTimeToSeconds({ time: editor.playback.getCurrentTime() })).toBeCloseTo(4, 3);
		expect(editor.selection.getSelectedElements()).toEqual([{ trackId: "t-text", elementId: "title" }]);
	});
});

describe("this session's drafts, from the AI indicator (#1731)", () => {
	test("kept newest first for the open project, at most SESSION_DRAFTS; dismissing the card keeps them", () => {
		const before = fixture();
		const after = drafted(before);
		for (let i = 0; i < SESSION_DRAFTS + 2; i++) showAppliedDraft({ ...draftOf(before, after), label: `Draft ${i}` });
		const { session } = useAppliedDraft.getState();
		expect(session).toHaveLength(SESSION_DRAFTS);
		expect(session[0].label).toBe(`Draft ${SESSION_DRAFTS + 1}`);
		expect(session.every(({ at }) => at > 0)).toBe(true);
		dismissAppliedDraft();
		expect(useAppliedDraft.getState().session).toHaveLength(SESSION_DRAFTS);
		// Another project open: its drafts start over, and the first project's go.
		keepSessionOf("p1");
		expect(useAppliedDraft.getState().session).toHaveLength(SESSION_DRAFTS);
		showAppliedDraft({ ...draftOf(before, after), projectId: "p2" });
		expect(useAppliedDraft.getState().session.map(({ projectId }) => projectId)).toEqual(["p2"]);
		keepSessionOf("p3");
		expect(useAppliedDraft.getState().session).toEqual([]);
	});

	test("the dialog lists the drafts once an AI is connected; without one it shows how to connect", () => {
		expect(aiDialogView("none")).toBe("connect");
		expect(aiDialogView("connected")).toBe("drafts");
		expect(aiDialogView("working")).toBe("drafts");
	});

	test("each draft with its time, label and number of changes; What changed goes to a change and closes the list", async () => {
		const { editor } = applyDraft();
		showAppliedDraft({ ...draftOf(editor.scenes.getScenes(), editor.scenes.getScenes()), label: null, applied: 1, failed: 2 });
		let chosen = 0;
		await render(<SessionDrafts projectId="p1" onChoose={() => chosen++} />);
		const rows = [...dom.document.querySelectorAll("[data-session-draft]")];
		expect(rows.map((row) => row.querySelector("span")?.textContent)).toEqual(["Draft", "Tighter intro"]);
		expect(rows.map((row) => row.querySelectorAll("span")[1]?.textContent)).toEqual(["1 change · 2 could not be applied", "3 changes"]);
		expect(rows[1].querySelector("time")?.textContent).toMatch(/^\d{2}[.:]\d{2}( [AP]M)?$/);
		const toggle = rows[1].querySelector("button[aria-expanded]") as unknown as HTMLButtonElement;
		expect(toggle.getAttribute("aria-expanded")).toBe("false");
		expect((dom.document.getElementById(toggle.getAttribute("aria-controls")!) as unknown as HTMLElement | null)?.hidden).toBe(true);
		await act(async () => toggle.click());
		expect(toggle.getAttribute("aria-expanded")).toBe("true");
		const list = dom.document.getElementById(toggle.getAttribute("aria-controls")!);
		expect([...list!.querySelectorAll("li")].map((row) => row.querySelector("span span")?.textContent)).toEqual(["box", "title", "said"]);
		await act(async () => { (list!.querySelectorAll("button")[1] as unknown as HTMLButtonElement).click(); });
		expect(mediaTimeToSeconds({ time: editor.playback.getCurrentTime() })).toBeCloseTo(4, 3);
		expect(chosen).toBe(1);
		// Undone (Redo would bring it back): the row says so.
		await act(async () => { editor.command.undo(); });
		expect(rows[1].querySelectorAll("span")[1]?.textContent).toBe("3 changes · Undone");
		// Another project: none of these.
		await act(async () => { root?.render(<LocaleProvider initialLocale="en"><SessionDrafts projectId="p2" /></LocaleProvider>); });
		expect(dom.document.querySelector("[data-session-drafts] p")?.textContent).toBe("No draft has been applied to this video since it was opened.");
	});

	test("a change with nothing to show on the open timeline (another Mix) leaves the list open", async () => {
		const { editor, draft } = applyDraft();
		const [main] = editor.scenes.getScenes();
		const other = { ...main, id: "other", tracks: { overlay: [], main: { ...main.tracks.main, elements: [] }, audio: [] } } as TScene;
		editor.scenes.setScenes({ scenes: [...editor.scenes.getScenes(), other], activeSceneId: "other" });
		let chosen = 0;
		await render(<ChangeList draft={draft} onChoose={() => chosen++} />);
		const buttons = [...dom.document.querySelectorAll("[data-draft-card-list] button")] as unknown as HTMLButtonElement[];
		expect(buttons).toHaveLength(3);
		for (const row of buttons) await act(async () => { row.click(); });
		expect(chosen).toBe(0);
		expect(editor.selection.getSelectedElements()).toEqual([]);
	});

	test("one line says what changed while the project was closed, after the card of a draft applied here", async () => {
		const { draft } = applyDraft();
		const away = { projectId: "p1", before: draft.before, after: draft.after, mediaName: new Map<string, string>(), count: "7" };
		useWhileAway.setState({ away });
		await render(<AppliedDraftCard />);
		expect([button("data-draft-card") !== null, button("data-away-card")]).toEqual([true, null]);
		await act(async () => { button("data-draft-card-dismiss")!.click(); });
		const line = "Your AI changed 7 things since you were last here.";
		expect(dom.document.querySelector("[data-away-card] span")?.textContent).toBe(line);
		expect(dom.document.querySelector("[data-draft-card-status]")?.textContent).toBe(line);
		for (const marker of ["data-draft-card-play", "data-draft-card-changes", "data-draft-card-versions"]) expect(button(marker)).not.toBeNull();
		expect(button("data-draft-card-undo")).toBeNull();
		await act(async () => { button("data-draft-card-dismiss")!.click(); });
		expect([button("data-away-card"), useWhileAway.getState().away]).toEqual([null, null]);
		// Another project's line is not shown, and goes.
		await act(async () => { useWhileAway.setState({ away: { ...away, count: "1" } }); });
		expect(dom.document.querySelector("[data-away-card] span")?.textContent).toBe("Your AI changed 1 thing since you were last here.");
		await act(async () => { useWhileAway.setState({ away: { ...away, projectId: "p2" } }); });
		expect([button("data-away-card"), useWhileAway.getState().away]).toEqual([null, null]);
	});

	test("the card keeps only the open project's drafts for the list", async () => {
		applyDraft();
		const [kept] = useAppliedDraft.getState().session;
		useAppliedDraft.setState({ session: [kept, { ...kept, id: 99, projectId: "p2" }] });
		await render(<AppliedDraftCard />);
		expect(useAppliedDraft.getState().session.map(({ id }) => id)).toEqual([kept.id]);
	});
});
