import { afterEach, expect, mock, spyOn, test } from "bun:test";
import type { MediaAsset } from "@/media/types";
import type { TProject } from "@/project/types";
import { audio, fixture, scene, t } from "@/timeline/__tests__/compound-fixtures";
import { runMigrations } from "@/actions/keybindings/migrations";
import { decodePersistedKeybindingsState } from "@/actions/keybindings/persistence";
import { isStorageQuotaExceededError } from "@/services/storage/quota";
import type { MicrophoneInput } from "./microphone";
import type { TakeInfo, UnfinishedTakes } from "./unfinished-take";
import type { PointerEvent as ReactPointerEvent } from "react";
import { PlayheadController } from "@/timeline/controllers/playhead-controller";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");
const { placeTake, placeTakeCommand } = await import("./take-placement");
const { VoiceOver } = await import("./voice-over");
const { microphoneName } = await import("./microphone");
const { useScriptPanel } = await import("./script-store");

const asset = (number: number, duration = 1) => ({
	mediaId: `recording-${number}`, name: `Voice ${number}`, duration: t(duration),
});

function setup({ empty = false } = {}) {
	const tracks = fixture()[0].tracks;
	const scenes = [scene("main", empty ? {
		main: { ...tracks.main, elements: [] }, overlay: [], audio: [],
	} : tracks)];
	const editor = EditorCore.getInstance();
	editor.save.stop();
	editor.project.setActiveProject({
		project: {
			metadata: { id: "voice-test", name: "Recorder", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes, currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as unknown as TProject,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	return editor;
}

afterEach(() => EditorCore.reset());

test("Shift+R is added to stored shortcuts only when unbound", () => {
	// Later versions add other keys: only Shift+R and the user's own keys are checked here.
	const migrated = (state: unknown) =>
		Object.fromEntries(decodePersistedKeybindingsState({ state: runMigrations({ state, fromVersion: 8 }) })?.keybindings ?? []);
	const state = { isCustomized: true, keybindings: { space: "toggle-play" } };
	expect(migrated(state)).toMatchObject({ space: "toggle-play", "shift+r": "record-voice-over" });
	const custom = { ...state, keybindings: { ...state.keybindings, "shift+r": "undo" } };
	expect(migrated(custom)).toMatchObject({ space: "toggle-play", "shift+r": "undo" });
});

test("a full disk is reported as a storage capacity error", () => {
	expect(isStorageQuotaExceededError({ error: new Error("Storage failed (400): ENOSPC") })).toBe(true);
});

test("insert, retake and take swap each undo in one step with ripple enabled", () => {
	const editor = setup();
	editor.command.isRippleEnabled = true;
	const read = () => editor.scenes.getActiveScene().tracks;
	const original = read();
	// There is music over this interval. Both takes must use a free track.
	const startTime = t(2);
	const first = placeTake({ tracks: original, take: asset(1), startTime, candidates: [] })!;
	const apply = (before: typeof original, after: typeof original) =>
		editor.command.execute({ command: placeTakeCommand({ before, after }) });
	apply(original, first.tracks);
	expect(first.anchor.trackId).not.toBe("t-music");
	expect(first.anchor.element.startTime).toBe(startTime);
	editor.command.undo();
	expect(read()).toEqual(original);
	expect(editor.command.canUndo()).toBe(false);
	editor.command.redo();
	const before = read();
	const second = placeTake({ tracks: before, take: asset(2, 2), startTime, candidates: [first.anchor] })!;
	expect(second.anchor.trackId).toBe(first.anchor.trackId);
	apply(before, second.tracks);
	expect(read().audio.find(({ id }) => id === "t-music")?.elements).toEqual(original.audio[0].elements);
	editor.command.undo();
	expect(read()).toEqual(before);
	editor.command.redo();
	const beforeSwap = read();
	const swap = placeTake({ tracks: beforeSwap, take: asset(1), startTime, candidates: [second.anchor, first.anchor] })!;
	apply(beforeSwap, swap.tracks);
	expect(swap.anchor.element.mediaId).toBe("recording-1");
	editor.command.undo();
	expect(read()).toEqual(beforeSwap);
});

test("a longer take finds a free track; moving, trimming, splitting or deleting protects the prior edit", () => {
	const original = fixture()[0].tracks;
	const startTime = t(0);
	const first = placeTake({ tracks: original, take: asset(1), startTime, candidates: [], preferredTrackId: "t-music" })!;
	expect(first.anchor.trackId).toBe("t-music");
	const longer = placeTake({ tracks: first.tracks, take: asset(2, 2), startTime, candidates: [first.anchor] })!;
	expect(longer.anchor.trackId).not.toBe(first.anchor.trackId);
	expect(longer.tracks.audio.find(({ id }) => id === "t-music")?.elements).toEqual(original.audio[0].elements);
	const { element } = first.anchor;
	const edits = [
		[{ ...element, startTime: t(4) }],
		[{ ...element, trimStart: t(.25), duration: t(.75) }],
		[{ ...element, duration: t(.5) }, { ...element, id: "split", startTime: t(.5), duration: t(.5) }],
		[],
	];
	for (const changed of edits) {
		const tracks = { ...original, audio: [{ ...original.audio[0], elements: [...changed, audio("music", 1.5, 2)] }] };
		const result = placeTake({ tracks, take: asset(2), startTime, candidates: [first.anchor], preferredTrackId: "t-music" })!;
		expect(result.anchor.element.id).not.toBe(element.id);
		for (const edit of changed) expect(result.tracks.audio.flatMap(({ elements }) => elements).includes(edit)).toBe(true);
	}
});

test("a new take skips muted tracks, while a retake keeps its own track", () => {
	const original = fixture()[0].tracks;
	const muted = { ...original, audio: original.audio.map((track) => ({ ...track, muted: true })) };
	const first = placeTake({ tracks: muted, take: asset(1), startTime: t(20), candidates: [], preferredTrackId: "t-music" })!;
	expect(muted.audio.some(({ id }) => id === first.anchor.trackId)).toBe(false);
	const track = first.tracks.audio.find(({ id }) => id === first.anchor.trackId)!;
	expect(track.muted).toBe(false);
	const reviewed = { ...first.tracks, audio: first.tracks.audio.map((item) => item === track ? { ...track, muted: true } : item) };
	const second = placeTake({ tracks: reviewed, take: asset(2), startTime: t(20), candidates: [first.anchor] })!;
	expect(second.anchor.trackId).toBe(first.anchor.trackId);
});

test("a retake keeps a take whose track was locked, and goes on another track", () => {
	const first = placeTake({ tracks: fixture()[0].tracks, take: asset(1), startTime: t(20), candidates: [] })!;
	const locked = { ...first.tracks, audio: first.tracks.audio.map((track) => track.id === first.anchor.trackId ? { ...track, locked: true } : track) };
	const second = placeTake({ tracks: locked, take: asset(2), startTime: t(20), candidates: [first.anchor] })!;
	expect(second.anchor.trackId).not.toBe(first.anchor.trackId);
	expect(second.tracks.audio.find(({ id }) => id === first.anchor.trackId)?.elements).toContain(first.anchor.element);
});

/** The browser's storage for takes in progress, as lists of samples. */
function takesInStorage(found: { info: TakeInfo; chunks: Int16Array<ArrayBuffer>[] } | null = null) {
	const takes: { info: TakeInfo; samples: number[]; removed: boolean; released: boolean }[] = [];
	const keep = (info: TakeInfo, samples: number[] = []) => {
		const take = { info, samples, removed: false, released: false };
		takes.push(take);
		return {
			add: async (chunks: readonly Int16Array<ArrayBuffer>[]) => { for (const chunk of chunks) take.samples.push(...chunk); },
			remove: async () => { take.removed = true; },
			release: () => { take.released = true; },
		};
	};
	const store: UnfinishedTakes = { start: (info) => keep(info), find: async () => found && { ...found, partial: false, kept: keep(found.info) } };
	return { takes, store };
}

function harness({ samples = Int16Array.of(500, 10, -500), failImport = false, storage = takesInStorage(), keepMs = 60_000 } = {}) {
	const editor = setup({ empty: true });
	let onLost = () => {};
	const clock = { now: 1 };
	const close = mock(() => {});
	const mic: MicrophoneInput = {
		sampleRate: 48000, inputLatency: 0, outputLatency: 0, deviceId: "", label: "Headset",
		getTime: () => clock.now,
		start: (callback) => callback(48000),
		restart: (callback) => callback(48000),
		taken: (from) => [samples].slice(from),
		stop: async () => { close(); return { chunks: [samples], complete: true }; },
		close,
	};
	const manager = new VoiceOver(editor, async (_options, _signal, _level, lost) => {
		onLost = lost;
		return mic;
	}, 1, 20, storage.store, keepMs);
	const assets: MediaAsset[] = [];
	spyOn(editor.media, "getAssets").mockImplementation(() => assets);
	const importFile = spyOn(editor.media, "importFile").mockImplementation(async ({ file, name }) => {
		if (failImport) return null;
		const imported: MediaAsset = { file, name: name ?? file.name, id: crypto.randomUUID(), type: "audio" };
		assets.push(imported);
		return imported;
	});

	function waitFor(predicate: () => boolean): Promise<void> {
		if (predicate()) return Promise.resolve();
		return new Promise((resolve) => {
			const unsubscribe = manager.subscribe(() => {
				if (!predicate()) return;
				unsubscribe();
				resolve();
			});
		});
	}

	async function start(record = true) {
		manager.openSetup();
		await waitFor(() => manager.getSnapshot().ready);
		manager.record();
		if (record) await waitFor(() => manager.getSnapshot().phase === "recording");
	}
	return { editor, manager, takes: storage.takes, waitFor, close, start, importFile, clock, onLost: () => onLost() };
}

test("a take is in the browser's storage while it is recorded, until it is on the timeline", async () => {
	const { manager, start, takes } = harness();
	await start();
	expect(takes).toMatchObject([{ info: { projectId: "voice-test", sceneId: "main", startTime: 0, sampleRate: 48000 }, samples: [], removed: false }]);
	manager.startOver();
	expect(takes.map(({ removed }) => removed)).toEqual([true, false]);
	await manager.stop();
	expect(manager.getSnapshot().phase).toBe("review");
	expect(takes[1]).toMatchObject({ samples: [500, 10, -500], removed: true });
});

test("what is said goes to storage before the take is stopped, each sample once", async () => {
	const { manager, start, takes } = harness({ keepMs: 1 });
	await start();
	for (let wait = 0; wait < 200 && !takes[0].samples.length; wait++) await Bun.sleep(5);
	expect(takes[0].samples).toEqual([500, 10, -500]);
	await manager.stop();
	expect(takes[0]).toMatchObject({ samples: [500, 10, -500], removed: true });
});

test("a take that could not be saved stays in the browser's storage until it is discarded", async () => {
	const { manager, start, takes } = harness({ failImport: true });
	await start();
	await manager.stop();
	expect(manager.getSnapshot().phase).toBe("recovery");
	expect(takes[0]).toMatchObject({ samples: [500, 10, -500], removed: false });
	manager.discard();
	expect(takes[0].removed).toBe(true);
});

const cutOff = (samples: number[], sceneId = "main") => takesInStorage({
	info: { projectId: "voice-test", sceneId, startTime: t(2), sampleRate: 48000, trimFrames: 1, scriptFrom: "A04" },
	chunks: [Int16Array.from(samples.slice(0, 2)), Int16Array.from(samples.slice(2))],
});

test.each(["main", "a deleted scene"])("a take cut off when the page closed is offered again, and goes where it was said (%s)", async (sceneId) => {
	const { editor, manager, takes, importFile, waitFor } = harness({ storage: cutOff([9, 500, 10, -500], sceneId) });
	spyOn(editor.media, "isProjectMediaLoaded").mockReturnValue(true);
	editor.project.setActiveProject({ project: editor.project.getActive() });
	await waitFor(() => manager.getSnapshot().phase === "recovery");
	expect(manager.getSnapshot().error).toBe("recording.unfinishedTake");
	expect(manager.canRetry()).toBe(true);
	await manager.retryTake();
	const [element] = editor.scenes.getActiveScene().tracks.audio.flatMap(({ elements }) => elements);
	expect(element).toMatchObject({ name: "Voice 1 · A04", startTime: t(2) });
	const { file } = importFile.mock.calls[0][0];
	expect([...new Int16Array((await (file as File).arrayBuffer()).slice(44))]).toEqual([500, 10, -500]);
	expect(takes[0].removed).toBe(true);
});

test("a take found while the microphone was opened is offered once that is closed", async () => {
	const storage = cutOff([9, 500, 10, -500]);
	const { find } = storage.store;
	const read = Promise.withResolvers<void>();
	storage.store.find = async (projectId) => { await read.promise; return find(projectId); };
	const { editor, manager, takes, waitFor } = harness({ storage });
	spyOn(editor.media, "isProjectMediaLoaded").mockReturnValue(true);
	editor.project.setActiveProject({ project: editor.project.getActive() });
	manager.openSetup();
	read.resolve();
	await waitFor(() => manager.getSnapshot().ready);
	await Bun.sleep(0);
	expect(manager.getSnapshot().phase).toBe("setup");
	expect(takes).toMatchObject([{ released: true, removed: false }]);
	manager.closeSetup();
	await waitFor(() => manager.getSnapshot().phase === "recovery");
	expect(takes[1]).toMatchObject({ released: false, removed: false });
});

test("nothing is offered when nobody spoke before the page closed", async () => {
	const { editor, manager, takes } = harness({ storage: cutOff([9, 0, 1, 0]) });
	spyOn(editor.media, "isProjectMediaLoaded").mockReturnValue(true);
	editor.project.setActiveProject({ project: editor.project.getActive() });
	await Bun.sleep(0);
	expect(takes[0].removed).toBe(true);
	expect(manager.getSnapshot().phase).toBe("idle");
});

test("count-in cancellation releases the mic and creates no timeline history", async () => {
	const { editor, manager, close, start, importFile } = harness();
	try {
		editor.playback.setVolume({ volume: .35 });
		await start(false);
		manager.stop();
		expect(close).toHaveBeenCalled();
		expect(editor.playback.getOutputVolume()).toBe(.35);
		expect(importFile).not.toHaveBeenCalled();
		expect(editor.command.canUndo()).toBe(false);
	} finally { manager.dispose(); }
});

test("a coalesced scrub seek interrupts the recorder through PlaybackManager", async () => {
	const { editor, manager, start, importFile } = harness();
	const events = new EventTarget();
	const target = Object.assign(new EventTarget(), {
		setPointerCapture() {},
		hasPointerCapture: () => true,
		releasePointerCapture() {},
	});
	const frames = new Map<number, FrameRequestCallback>();
	let nextFrame = 0;
	const globals = {
		window: events, document: new EventTarget(),
		requestAnimationFrame: (callback: FrameRequestCallback) => {
			frames.set(++nextFrame, callback);
			return nextFrame;
		},
		cancelAnimationFrame: (id: number) => frames.delete(id),
	};
	const descriptors = Object.entries(globals).map(([key, value]) => {
		const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
		Object.defineProperty(globalThis, key, { value, configurable: true });
		return [key, descriptor] as const;
	});
	const controller = new PlayheadController({ configRef: { current: {
		zoomLevel: 1,
		getDuration: () => editor.timeline.getTotalDuration(),
		getProjectSession: () => editor.project.getSession(),
		getSceneId: () => editor.scenes.getActiveScene().id,
		getCurrentTime: () => editor.playback.getCurrentTime(),
		getActiveProjectFps: () => editor.project.getActive().settings.fps,
		isShiftHeld: () => true,
		isSnappingEnabled: () => true,
		getIsPlaying: () => editor.playback.getIsPlaying(),
		getRulerEl: () => ({ getBoundingClientRect: () => ({ left: 0 }) }) as HTMLDivElement,
		getRulerScrollEl: () => null,
		getTracksScrollEl: () => null,
		getPlayheadEl: () => null,
		getSceneTracks: () => editor.scenes.getActiveScene().tracks,
		getSceneBookmarks: () => [],
		seek: (time) => editor.playback.seek({ time }),
		pause: () => editor.playback.pause(),
		setScrubbing: (isScrubbing) => editor.playback.setScrubbing({ isScrubbing }),
		setTimelineViewState: () => {},
	} } });
	try {
		controller.onRulerPointerDown({
			target, currentTarget: target, clientX: 0, button: 0, buttons: 1,
			pointerId: 1, isPrimary: true, preventDefault() {},
		} as unknown as ReactPointerEvent);
		await start();
		const interrupt = spyOn(editor.playback, "seek");
		events.dispatchEvent(Object.assign(new Event("pointermove"), { clientX: 50, buttons: 1, pointerId: 1 }));
		// The empty fixture clamps the seek back to zero. Give the queued move
		// a different live time so the controller emits an explicit seek.
		const readTime = spyOn(editor.playback, "getCurrentTime").mockReturnValueOnce(t(0.5));
		expect(manager.getSnapshot().phase).toBe("recording");
		for (const [id, frame] of [...frames]) {
			frames.delete(id);
			frame(0);
		}
		readTime.mockRestore();
		expect(interrupt).toHaveBeenCalledTimes(1);
		expect(manager.getSnapshot().phase).toBe("saving");
		await manager.stop();
		expect(manager.getSnapshot().phase).toBe("review");
		expect(importFile).toHaveBeenCalledTimes(1);
	} finally {
		controller.destroy();
		manager.dispose();
		for (const [key, descriptor] of descriptors) {
			if (descriptor) Object.defineProperty(globalThis, key, descriptor);
			else Reflect.deleteProperty(globalThis, key);
		}
	}
});

test.each(["stop", "pause", "seek", "unplug", "navigation", "empty", "silent", "import failure", "originally muted"] as const)(
	"%s releases recording mute and keeps valid audio or a recoverable WAV",
	async (exit) => {
		const { editor, manager, close, start, importFile, onLost } = harness({
			samples: exit === "empty" ? new Int16Array() : exit === "silent" ? new Int16Array(8) : undefined,
			failImport: exit === "import failure",
		});
		try {
			const { playback } = editor;
			const reveal = spyOn(playback, "revealPlayhead");
			playback.setVolume({ volume: .35 });
			if (exit === "originally muted") playback.mute();
			await start();
			expect(playback.getOutputVolume()).toBe(0);
			expect(playback.getIsPlaying()).toBe(false);
			if (exit === "pause") playback.pause();
			if (exit === "seek") playback.seek({ time: t(0) });
			if (exit === "unplug") onLost();
			if (exit === "navigation") await manager.finishForNavigation();
			else await manager.stop();
			expect(close).toHaveBeenCalled();
			expect(playback.getOutputVolume()).toBe(exit === "originally muted" ? 0 : .35);
			if (exit === "originally muted") {
				expect(playback.isMuted()).toBe(true);
				playback.unmute();
				expect(playback.getVolume()).toBe(.35);
			}
			if (exit === "empty" || exit === "silent") {
				expect(importFile).not.toHaveBeenCalled();
				expect(manager.getSnapshot().phase).toBe(exit === "silent" ? "recovery" : "idle");
			} else if (exit === "import failure") {
				expect(manager.getSnapshot().phase).toBe("recovery");
				expect(manager.canRetry()).toBe(true);
			} else {
				expect(manager.getSnapshot().phase).toBe("review");
				expect(editor.scenes.getActiveScene().tracks.audio[0].elements[0].startTime).toBe(t(0));
				expect(reveal).toHaveBeenCalled();
			}
		} finally { manager.dispose(); }
	},
);

test("the mic toggle during review keeps the take instead of stacking a second recording", async () => {
	const { editor, manager, start, importFile } = harness();
	try {
		await start();
		await manager.stop();
		expect(manager.getSnapshot().phase).toBe("review");
		manager.toggle();
		expect(manager.getSnapshot().phase).toBe("idle");
		expect(importFile).toHaveBeenCalledTimes(1);
		expect(editor.scenes.getActiveScene().tracks.audio.flatMap((track) => track.elements).length).toBe(1);
		manager.toggle();
		expect(manager.getSnapshot().phase).toBe("setup");
	} finally { manager.dispose(); }
});

test("Save WAV keeps the take until it is closed, then a timed-out write that lands later is dropped, without an Undo step", async () => {
	const { editor, manager, start, importFile } = harness();
	const click = mock(() => {});
	const globals = {
		document: { createElement: () => ({ click }), body: { appendChild() {}, removeChild() {} } },
		URL: Object.assign(Object.create(URL), { createObjectURL: () => "blob:take", revokeObjectURL() {} }),
	};
	const descriptors = Object.entries(globals).map(([key, value]) => {
		const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
		Object.defineProperty(globalThis, key, { value, configurable: true });
		return [key, descriptor] as const;
	});
	const assets = editor.media.getAssets();
	spyOn(editor.media, "setAssets").mockImplementation(({ assets: next }) => { assets.splice(0, assets.length, ...next); });
	const persist = spyOn(editor.media, "persistBinChange").mockResolvedValue(undefined);
	try {
		await start();
		const importNow = importFile.getMockImplementation()!;
		let finishWrite = () => {};
		importFile.mockImplementation((params) => new Promise((resolve) => {
			finishWrite = () => resolve(importNow(params));
		}));
		await manager.stop();
		expect(manager.getSnapshot().phase).toBe("recovery");
		manager.saveWav();
		expect(click).toHaveBeenCalledTimes(1);
		// The file may not have arrived: the take can be saved again.
		expect(manager.getSnapshot()).toMatchObject({ phase: "recovery", error: "recording.wavSaved" });
		manager.saveWav();
		expect(click).toHaveBeenCalledTimes(2);
		manager.discard();
		expect(manager.getSnapshot().phase).toBe("idle");
		finishWrite();
		await Bun.sleep(0);
		await Bun.sleep(0);
		expect(editor.media.getAssets()).toEqual([]);
		expect(persist).toHaveBeenCalledWith(expect.objectContaining({ asset: null }));
		expect(editor.command.canUndo()).toBe(false);
	} finally {
		manager.dispose();
		for (const [key, descriptor] of descriptors) {
			if (descriptor) Object.defineProperty(globalThis, key, descriptor);
			else Reflect.deleteProperty(globalThis, key);
		}
	}
});

test("a chosen microphone that is busy leaves the others to choose from", async () => {
	const editor = setup({ empty: true });
	const tried: string[] = [];
	const manager = new VoiceOver(editor, async ({ deviceId }) => {
		tried.push(deviceId);
		if (deviceId === "usb") throw Object.assign(new Error("busy"), { name: "NotReadableError" });
		return { sampleRate: 48000, inputLatency: 0, outputLatency: 0, deviceId, getTime: () => 1, start: () => {}, stop: async () => ({ chunks: [], complete: true }), close() {} } as unknown as MicrophoneInput;
	}, 1, 20);
	// Chosen and remembered the last time.
	let kept = JSON.stringify({ deviceId: "usb" });
	const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
	Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => kept, setItem: (_: string, value: string) => { kept = value; } } });
	const descriptor = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
	Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { enumerateDevices: async () => [{ kind: "audioinput", deviceId: "usb", label: "USB" }, { kind: "audioinput", deviceId: "built-in", label: "Built-in" }] } });
	const settled = async (done: () => boolean) => { for (let i = 0; i < 50 && !done(); i++) await Bun.sleep(1); };
	try {
		manager.openSetup();
		await settled(() => !!manager.getSnapshot().error);
		expect(manager.getSnapshot().ready).toBe(false);
		expect(manager.getSnapshot().devices.map(({ deviceId }) => deviceId)).toEqual(["usb", "built-in"]);
		manager.changePreferences({ deviceId: "built-in" });
		await settled(() => manager.getSnapshot().ready);
		expect(manager.getSnapshot()).toMatchObject({ ready: true, error: null });
		expect(tried).toEqual(["usb", "built-in"]);
	} finally {
		manager.dispose();
		if (storage) Object.defineProperty(globalThis, "localStorage", storage);
		else Reflect.deleteProperty(globalThis, "localStorage");
		if (descriptor) Object.defineProperty(navigator, "mediaDevices", descriptor);
		else Reflect.deleteProperty(navigator, "mediaDevices");
	}
});

test("an abandoned take that a clip already uses stays in the bin", () => {
	const { editor, manager } = harness();
	try {
		const assets = editor.media.getAssets();
		assets.push({ id: "media-voice", name: "Voice", type: "audio", file: new File([], "voice.wav") });
		const active = editor.scenes.getActiveScene();
		spyOn(editor.scenes, "getScenes").mockReturnValue([
			{ ...active, tracks: { ...active.tracks, audio: [{ ...active.tracks.audio[0], elements: [audio("voice", 0, 1)] }] } },
		] as never);
		const projectId = editor.project.getActive().metadata.id;
		expect(editor.media.discardUnusedAsset({ projectId, id: "media-voice" })).toBe(false);
		expect(assets.map(({ id }) => id)).toEqual(["media-voice"]);
	} finally { manager.dispose(); }
});

test("storage that never answers releases navigation, and retry waits for the running write", async () => {
	const { editor, manager, close, start, importFile } = harness();
	try {
		await start();
		const importNow = importFile.getMockImplementation()!;
		let finishWrite = () => {};
		importFile.mockImplementation((params) => new Promise((resolve) => {
			finishWrite = () => resolve(importNow(params));
		}));
		await manager.finishForNavigation();
		expect(close).toHaveBeenCalled();
		expect(manager.getSnapshot().phase).toBe("recovery");
		expect(manager.canRetry()).toBe(true);
		expect(editor.command.canUndo()).toBe(false);
		await manager.retryTake();
		expect(manager.getSnapshot().phase).toBe("recovery");
		const retry = manager.retryTake();
		finishWrite();
		await retry;
		expect(importFile).toHaveBeenCalledTimes(1);
		expect(manager.getSnapshot().phase).toBe("review");
		expect(editor.scenes.getActiveScene().tracks.audio[0].elements.length).toBe(1);
	} finally { manager.dispose(); }
});

test("natural playback end leaves the recording open, while a scope change cannot insert it into the new scene", async () => {
	const { editor, manager, start, importFile } = harness();
	try {
		await start();
		editor.playback.finishAtTimelineEnd();
		expect(manager.getSnapshot().phase).toBe("recording");
		const current = editor.scenes.getActiveScene();
		const next = scene("other", current.tracks);
		editor.scenes.setScenes({ scenes: [current, next], activeSceneId: next.id });
		await manager.stop();
		expect(importFile).not.toHaveBeenCalled();
		expect(manager.getSnapshot().phase).toBe("recovery");
		expect(manager.canRetry()).toBe(false);
		expect(editor.scenes.getActiveScene().tracks.audio).toEqual([]);
		expect(editor.playback.getOutputVolume()).toBe(1);
	} finally { manager.dispose(); }
});

test("Discard closes recovery without downloading a file, so a new recording can start", async () => {
	const { manager, start } = harness({ samples: new Int16Array(8) });
	const click = mock(() => {});
	const previous = Object.getOwnPropertyDescriptor(globalThis, "document");
	Object.defineProperty(globalThis, "document", { value: { createElement: () => ({ click }), body: { appendChild() {}, removeChild() {} } }, configurable: true });
	try {
		await start();
		await manager.stop();
		// A silent take cannot be retried: before, Save WAV was the only way out.
		expect(manager.getSnapshot().phase).toBe("recovery");
		expect(manager.canRetry()).toBe(false);
		manager.discard();
		expect(click).not.toHaveBeenCalled();
		expect(manager.getSnapshot().phase).toBe("idle");
		manager.toggle();
		expect(manager.getSnapshot().phase).toBe("setup");
	} finally {
		manager.dispose();
		if (previous) Object.defineProperty(globalThis, "document", previous);
		else Reflect.deleteProperty(globalThis, "document");
	}
});

test("a take recorded with the Script panel open is named by the lines on screen", async () => {
	const { scriptLineInView } = await import("./script-store");
	const { editor, manager, start, importFile } = harness();
	// The second take starts where the first one plays: no playback in this test.
	spyOn(editor.playback, "play").mockImplementation(() => {});
	try {
		useScriptPanel.setState({ open: true, currentCode: "A03" });
		expect(scriptLineInView()).toBe("A03");
		await start();
		// The person reads on while recording; the take ends on A05.
		useScriptPanel.setState({ currentCode: "A05" });
		await manager.stop();
		expect(importFile.mock.calls[0][0].name).toBe("Voice 1 · A03–A05");
		manager.done();
		// A panel that is closed names nothing, and the next number skips a named take.
		useScriptPanel.setState({ open: false, currentCode: "A06" });
		expect(scriptLineInView()).toBeNull();
		await start();
		await manager.stop();
		expect(importFile.mock.calls[1][0].name).toBe("Voice 2");
	} finally {
		useScriptPanel.setState({ open: false, currentCode: null });
		manager.dispose();
	}
});

test("take numbers skip names with lines and file extensions, in either language", async () => {
	const { nextTakeNumber } = await import("./voice-over");
	const { takeNameWithLines } = await import("./script-store");
	const templates = ["Voice {number}", "Rekaman {number}"];
	expect(nextTakeNumber(["Voice 1", "Voice 2 · A03–A05", "Rekaman 3.wav", "Voiceover 4", "music"], templates)).toBe(4);
	expect(nextTakeNumber(["Voice 2"], templates)).toBe(1);
	expect(takeNameWithLines("Voice 3", "A03", "A03")).toBe("Voice 3 · A03");
	expect(takeNameWithLines("Voice 3", null, "B01")).toBe("Voice 3 · B01");
	expect(takeNameWithLines("Voice 3", null, null)).toBe("Voice 3");
});

test("from the Script panel: one press records once the mic is ready, a second press stops", async () => {
	const { manager, importFile } = harness();
	try {
		const setup: boolean[] = [];
		const watch = manager.subscribe(() => { if (manager.getSnapshot().phase === "setup") setup.push(manager.isOpening()); });
		manager.recordNow();
		expect(manager.getSnapshot().phase).toBe("setup");
		// Given up before the microphone is there: nothing starts.
		manager.stop();
		expect([manager.getSnapshot().phase, manager.isOpening()]).toEqual(["idle", false]);
		manager.recordNow();
		await new Promise<void>((resolve) => {
			const off = manager.subscribe(() => {
				if (manager.getSnapshot().phase !== "recording") return;
				off();
				resolve();
			});
		});
		watch();
		// The microphone's menu has no reason to open at any moment.
		expect(setup).not.toContain(false);
		expect(setup.length).toBeGreaterThan(1);
		manager.recordNow();
		await new Promise<void>((resolve) => {
			const off = manager.subscribe(() => {
				if (manager.getSnapshot().phase !== "review") return;
				off();
				resolve();
			});
		});
		expect(importFile).toHaveBeenCalledTimes(1);
		// In review the button waits for Keep or Retake: it starts nothing.
		manager.recordNow();
		expect(manager.getSnapshot().phase).toBe("review");
	} finally { manager.dispose(); }
});

test("Start over drops what was said so far and goes on recording from the same spot", async () => {
	const { editor, manager, start, importFile, clock } = harness({ samples: new Int16Array(3 * 48_000).fill(500) });
	try {
		manager.startOver();
		expect(manager.getSnapshot().phase).toBe("idle");
		useScriptPanel.setState({ open: true, current: 2, currentCode: "A03" });
		await start();
		expect(manager.getSnapshot().micName).toBe("Headset");
		const spot = editor.playback.getCurrentTime();
		// Two seconds and two lines in, one was misread.
		useScriptPanel.setState({ current: 4, currentCode: "A05" });
		clock.now = 3;
		manager.startOver();
		expect(manager.getSnapshot().phase).toBe("recording");
		expect(editor.playback.getCurrentTime()).toBe(spot);
		// All of it is read again, from the line the take began with.
		expect(useScriptPanel.getState().current).toBe(2);
		useScriptPanel.setState({ currentCode: "A04" });
		await manager.stop();
		expect(importFile.mock.calls[0][0].name).toEndWith("· A03–A04");
		expect(importFile).toHaveBeenCalledTimes(1);
		expect(importFile.mock.calls[0][0].file.size).toBe(44 + 48_000 * 2);
		const [take, ...others] = editor.scenes.getActiveScene().tracks.audio.flatMap((track) => track.elements);
		expect([take.startTime, take.duration, others.length]).toEqual([spot, t(1), 0]);
	} finally {
		useScriptPanel.setState({ open: false, current: 0, currentCode: null });
		manager.dispose();
	}
});

test("the system default has the name of the microphone it stands for", () => {
	const devices = [
		{ deviceId: "default", label: "Default - Headset (USB)" }, { deviceId: "communications", label: "Communications - Webcam" },
		{ deviceId: "a", label: "Webcam" }, { deviceId: "b", label: "Headset (USB)" },
	];
	expect(microphoneName({ deviceId: "default", label: "Default - Headset (USB)" }, devices)).toBe("Headset (USB)");
	expect(microphoneName({ deviceId: "a", label: "Webcam" }, devices)).toBe("Webcam");
	// One name ends with the other: the longest is meant, whatever comes first.
	const twins = [{ deviceId: "a", label: "Microphone (Audio)" }, { deviceId: "b", label: "Headset Microphone (Audio)" }];
	expect(microphoneName({ deviceId: "default", label: "Default - Headset Microphone (Audio)" }, twins)).toBe("Headset Microphone (Audio)");
	// Names are not given yet: what the track says is all there is.
	expect(microphoneName({ deviceId: "x", label: "Built-in" }, [])).toBe("Built-in");
});

test("a count-in of 0 starts recording at once", async () => {
	const { manager } = harness();
	const phases: string[] = [];
	const off = manager.subscribe(() => phases.push(manager.getSnapshot().phase));
	try {
		manager.openSetup();
		await new Promise<void>((resolve) => {
			const wait = manager.subscribe(() => {
				if (!manager.getSnapshot().ready) return;
				wait();
				resolve();
			});
		});
		manager.changePreferences({ countIn: 0 });
		phases.length = 0;
		manager.record();
		expect(manager.getSnapshot().preferences.countIn).toBe(0);
		expect(phases).not.toContain("count-in");
		expect(phases[0]).toBe("starting");
	} finally {
		off();
		manager.dispose();
	}
});

test("Keep and next keeps the take and leaves the playhead at its end for the next line", async () => {
	const { editor, manager, start } = harness();
	try {
		await start();
		await manager.stop();
		expect(manager.getSnapshot().phase).toBe("review");
		const take = editor.scenes.getActiveScene().tracks.audio.flatMap((track) => track.elements)[0];
		expect(manager.keepAndNext()).toBe(true);
		expect(manager.getSnapshot().phase).toBe("idle");
		expect(Number(editor.playback.getCurrentTime())).toBe(take.startTime + take.duration);
		expect(editor.scenes.getActiveScene().tracks.audio.flatMap((track) => track.elements)).toHaveLength(1);
		// Nothing to keep outside review.
		expect(manager.keepAndNext()).toBe(false);
	} finally { manager.dispose(); }
});

/** Two phrases with a quiet second between them, at 48 kHz. */
const withPause = () => {
	const samples = new Int16Array(2 * 48_000).fill(20);
	const speak = (from: number, to: number) => { for (let i = from * 48_000; i < to * 48_000; i++) samples[i] = i % 2 ? 9000 : -9000; };
	speak(0, 0.5);
	speak(1.5, 2);
	return samples;
};

test("a kept take gets its pauses shortened when asked, in one Undo step, and the next line starts at its new end", async () => {
	const { editor, manager, start } = harness({ samples: withPause() });
	const clips = () => editor.scenes.getActiveScene().tracks.audio.flatMap((track) => track.elements);
	const seconds = (ticks: number) => Math.round((ticks / t(1)) * 100) / 100;
	try {
		await start();
		await manager.stop();
		// Offered, with what it would do; nothing is cut before the take is kept.
		expect(manager.getSnapshot().preferences.tighten).toBe(false);
		expect(manager.getSnapshot().pauses?.cuts).toHaveLength(1);
		manager.setTighten(true);
		const whole = clips();
		expect(whole).toHaveLength(1);
		const saved = manager.getSnapshot().pauses!.removed;
		expect(saved).toBeGreaterThan(0.6);
		expect(manager.keepAndNext()).toBe(true);
		expect(clips()).toHaveLength(2);
		// Both parts are the take: an edit can follow it, and the playhead waits where it ends now.
		expect(clips().every(({ id }) => manager.kept.has(id))).toBe(true);
		expect(seconds(editor.playback.getCurrentTime())).toBeCloseTo(2 - saved, 1);
		editor.command.undo();
		expect(clips()).toEqual(whole);
		editor.command.undo();
		expect(clips()).toHaveLength(0);
	} finally { manager.dispose(); }
});

test("a take the person changed by hand is kept as it is", async () => {
	const { editor, manager, start } = harness({ samples: withPause() });
	try {
		await start();
		await manager.stop();
		manager.setTighten(true);
		const { tracks } = editor.scenes.getActiveScene();
		editor.timeline.updateTracks({ ...tracks, audio: tracks.audio.map((track) => ({ ...track, elements: track.elements.map((element) => ({ ...element, startTime: t(3) })) })) });
		expect(manager.getSnapshot().pauses).toBeNull();
		manager.done();
		expect(editor.scenes.getActiveScene().tracks.audio.flatMap((track) => track.elements)).toHaveLength(1);
	} finally { manager.dispose(); }
});

test("a take nobody can hear well is told in the review", async () => {
	const { manager, start } = harness({ samples: new Int16Array(48_000).fill(300) });
	try {
		await start();
		await manager.stop();
		expect(manager.getSnapshot()).toMatchObject({ phase: "review", problem: "quiet" });
		manager.done();
		expect(manager.getSnapshot()).toMatchObject({ phase: "idle", problem: null, pauses: null });
	} finally { manager.dispose(); }
});
