import { afterEach, describe, expect, mock, test } from "bun:test";
import type { TProject } from "@/project/types";
import type { TScene, TimelineElement, TimelineTrack } from "@/timeline/types";
import { applyOps, diffScenes, invertOps, sameValue } from "@/sync/ops";
import { audio, rect, scene, t, text, video } from "./compound-fixtures";

// Random edit sequences through the editor's own commands, checked after every step:
// the timeline stays valid, every change is one Undo step that Undo and Redo restore exactly,
// and the change travels as ops (live sync) without loss.
// A failure prints its seed; replay it with PROPERTY_SEED=<seed> PROPERTY_RUNS=1.
// Stress it with, for example, PROPERTY_RUNS=500 PROPERTY_STEPS=80.

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");
const { cutRange } = await import("@/timeline/range-cut");

const FIRST_SEED = Number(process.env.PROPERTY_SEED ?? 1);
const RUNS = Number(process.env.PROPERTY_RUNS ?? 30);
const STEPS = Number(process.env.PROPERTY_STEPS ?? 40);
const FRAME = t(1 / 30);
/** Rounding allowed where speed turns timeline time into source time. */
const SOURCE_SLACK = 2;

function random(seed: number) {
	let state = seed >>> 0 || 1;
	return () => {
		state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
		return state / 4_294_967_296;
	};
}

/** Media clips carry their source length, so "plays past the end of its file" can be checked. */
function withSource<T extends TimelineElement>({ element, trimStart, trimEnd }: { element: T; trimStart: number; trimEnd: number }): T {
	const source = element.duration + t(trimStart) + t(trimEnd);
	return { ...element, trimStart: t(trimStart), trimEnd: t(trimEnd), sourceDuration: source } as T;
}

function startScenes(): TScene[] {
	return [
		scene("main", {
			overlay: [
				{ id: "t-text", name: "Text", type: "text", hidden: false, elements: [text("title", 1, 2), text("lower", 5, 2)] },
				{ id: "t-gfx", name: "Graphic", type: "graphic", hidden: false, elements: [rect("box", 2, 4)] },
			],
			main: {
				id: "t-main", name: "Main Track", type: "video", muted: false, hidden: false,
				elements: [withSource({ element: video("a", 0, 4), trimStart: 1, trimEnd: 1 }), withSource({ element: video("b", 4, 5), trimStart: 0, trimEnd: 0 })],
			},
			audio: [
				{ id: "t-music", name: "Audio", type: "audio", muted: false, elements: [withSource({ element: audio("music", 0, 8), trimStart: 0, trimEnd: 2 })] },
				{ id: "t-vo", name: "Voice", type: "audio", muted: false, elements: [withSource({ element: audio("take", 3, 3), trimStart: 0.5, trimEnd: 0 })] },
			],
		}),
	];
}

function setup() {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = startScenes();
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes, currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as unknown as TProject,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	return editor;
}
type Editor = ReturnType<typeof setup>;

/** A scene's `updatedAt` is when it last changed, and Undo is a change too: timelines compare without it. */
const withoutTimes = (scenes: TScene[]) => scenes.map(({ updatedAt: _, ...rest }) => rest);
type Pair = { actual: TScene[]; expected: TScene[] };
const sameTimeline = ({ actual, expected }: Pair) => sameValue(withoutTimes(actual), withoutTimes(expected));
const difference = ({ actual, expected }: Pair) =>
	JSON.stringify(diffScenes(expected, actual).filter((op) => !(op.op === "scene.set" && op.field === "updatedAt"))).slice(0, 1500);

const historyLength = (editor: Editor) => (editor.command as unknown as { history: unknown[] }).history.length;

function tracksOf(sceneItem: TScene): TimelineTrack[] {
	return [...sceneItem.tracks.overlay, sceneItem.tracks.main, ...sceneItem.tracks.audio];
}

type Ref = { track: TimelineTrack; element: TimelineElement };
function refsOf(editor: Editor): Ref[] {
	const active = editor.scenes.getActiveSceneOrNull();
	if (!active) return [];
	return tracksOf(active).flatMap((track) => (track.elements as TimelineElement[]).map((element) => ({ track, element })));
}

const end = (element: TimelineElement) => element.startTime + element.duration;
const rate = (element: TimelineElement) => ("retime" in element && element.retime?.rate) || 1;
const ref = ({ track, element }: Ref) => ({ trackId: track.id, elementId: element.id });

/** Everything that must hold after any step; returns what is wrong, empty when nothing is. */
function problems(scenes: TScene[]): string[] {
	const found: string[] = [];
	const ids = new Map<string, string>();
	for (const sceneItem of scenes) {
		for (const track of tracksOf(sceneItem)) {
			const elements = [...(track.elements as TimelineElement[])].sort((a, b) => a.startTime - b.startTime);
			elements.forEach((element, index) => {
				const where = `${sceneItem.id}/${track.id}/${element.id}`;
				const seen = ids.get(element.id);
				if (seen) found.push(`${where}: id also used at ${seen}`);
				ids.set(element.id, where);
				if (!(element.duration > 0)) found.push(`${where}: duration ${element.duration}`);
				if (element.startTime < 0) found.push(`${where}: starts at ${element.startTime}`);
				if (element.trimStart < 0 || element.trimEnd < 0) found.push(`${where}: trim ${element.trimStart}/${element.trimEnd}`);
				const source = (element as { sourceDuration?: number }).sourceDuration;
				if (source !== undefined) {
					const played = element.trimStart + element.duration * rate(element);
					if (played > source + SOURCE_SLACK) found.push(`${where}: plays ${played - source} ticks past the end of its source`);
				}
				const next = elements[index + 1];
				if (next && end(element) > next.startTime) found.push(`${where}: overlaps ${next.id} on its track`);
			});
		}
	}
	return found;
}

/** A free spot check, as the timeline's own drag and trim planning does before it sends an edit. */
function isFree({ track, start, length, ignore }: { track: TimelineTrack; start: number; length: number; ignore: string }): boolean {
	return (track.elements as TimelineElement[]).every((other) => other.id === ignore || end(other) <= start || other.startTime >= start + length);
}

type Step = { name: string; run: () => void } | null;

function pickStep({ editor, next }: { editor: Editor; next: () => number }): Step {
	const refs = refsOf(editor);
	const pick = <T,>(items: T[]): T | undefined => items[Math.floor(next() * items.length)];
	const target = pick(refs);
	const frames = ({ from, to }: { from: number; to: number }) => from + FRAME * Math.floor(next() * Math.max(1, Math.floor((to - from) / FRAME)));
	const kind = Math.floor(next() * 12);
	if (!target) return null;
	const { track, element } = target;
	switch (kind) {
		case 0: {
			if (element.duration < 2 * FRAME) return null;
			const at = frames({ from: element.startTime + FRAME, to: end(element) });
			const retainSide = pick(["both", "both", "left", "right"] as const)!;
			const closeGap = retainSide === "right" && next() < 0.5;
			return { name: `split ${element.id} at ${at} keeping ${retainSide}${closeGap ? " closing the gap" : ""}`, run: () => editor.timeline.splitElements({ elements: [ref(target)], splitTime: at as never, retainSide, closeGap }) };
		}
		case 1: return { name: `delete ${element.id}`, run: () => editor.timeline.deleteElements({ elements: [ref(target)] }) };
		case 2: return { name: `duplicate ${element.id}`, run: () => editor.timeline.duplicateElements({ elements: [ref(target)] }) };
		case 3: {
			const active = editor.scenes.getActiveSceneOrNull()!;
			const to = pick(tracksOf(active).filter((other) => other.type === track.type))!;
			const start = frames({ from: 0, to: t(12) });
			if (!isFree({ track: to, start, length: element.duration, ignore: element.id })) return null;
			return { name: `move ${element.id} to ${to.id} at ${start}`, run: () => editor.timeline.moveElements({ moves: [{ sourceTrackId: track.id, targetTrackId: to.id, elementId: element.id, newStartTime: start as never }] }) };
		}
		case 4: {
			// Trim the end: shorter, or longer into free space and the rest of the source.
			const source = (element as { sourceDuration?: number }).sourceDuration;
			const most = source === undefined ? element.duration + t(3) : Math.floor((source - element.trimStart) / rate(element) / FRAME) * FRAME;
			const duration = frames({ from: FRAME, to: Math.max(FRAME + 1, most + 1) });
			if (duration === element.duration || !isFree({ track, start: element.startTime, length: duration, ignore: element.id })) return null;
			const trimEnd = source === undefined ? element.trimEnd : Math.max(0, Math.round(source - element.trimStart - duration * rate(element)));
			return { name: `trim ${element.id} to ${duration}`, run: () => editor.timeline.updateElementTrim({ elementId: element.id, trimStart: element.trimStart, trimEnd: trimEnd as never, duration: duration as never }) };
		}
		case 5: {
			// Trim the start: the clip's end stays where it is.
			if (element.duration < 2 * FRAME) return null;
			const cut = frames({ from: FRAME, to: element.duration });
			const hasSource = (element as { sourceDuration?: number }).sourceDuration !== undefined;
			const trimStart = hasSource ? element.trimStart + Math.round(cut * rate(element)) : element.trimStart;
			return { name: `trim the start of ${element.id} by ${cut}`, run: () => editor.timeline.updateElementTrim({ elementId: element.id, trimStart: trimStart as never, trimEnd: element.trimEnd, startTime: (element.startTime + cut) as never, duration: (element.duration - cut) as never }) };
		}
		case 6: {
			if (element.type !== "video" && element.type !== "audio") return null;
			const speed = pick([0.5, 1, 1.5, 2, 3])!;
			return { name: `speed of ${element.id} to ${speed}`, run: () => { editor.timeline.updateElementRetime({ trackId: track.id, elementId: element.id, retime: speed === 1 ? undefined : { rate: speed } }); } };
		}
		case 7: {
			const at = frames({ from: 0, to: element.duration });
			const propertyPath = element.type === "audio" ? "volume" : "opacity";
			const value = element.type === "audio" ? -Math.floor(next() * 20) : Math.round(next() * 10) / 10;
			return { name: `keyframe ${propertyPath} of ${element.id} at ${at}`, run: () => editor.timeline.upsertKeyframes({ keyframes: [{ ...ref(target), propertyPath: propertyPath as never, time: at as never, value: value as never }] }) };
		}
		case 8: return { name: `${element.locked ? "unlock" : "lock"} ${element.id}`, run: () => editor.timeline.setElementsLocked({ elements: [ref(target)], locked: !element.locked }) };
		case 9: return { name: `hide or show ${element.id}`, run: () => editor.timeline.toggleElementsVisibility({ elements: [ref(target)] }) };
		case 10: {
			if (element.type === "compound") return { name: `ungroup ${element.id}`, run: () => { editor.timeline.ungroupCompound(ref(target)); } };
			const others = refs.filter((other) => other.element.id !== element.id && other.track.type !== "audio" && other.element.type !== "compound");
			const second = next() < 0.5 ? pick(others) : undefined;
			const picked = second ? [target, second] : [target];
			if (picked.some((item) => item.element.locked)) return null;
			return { name: `group ${picked.map((item) => item.element.id).join(" + ")}`, run: () => { editor.timeline.createCompound({ elements: picked.map(ref) }); } };
		}
		default: return { name: `ripple ${editor.command.isRippleEnabled ? "off" : "on"}`, run: () => { editor.command.isRippleEnabled = !editor.command.isRippleEnabled; } };
	}
}

function runSequence(seed: number) {
	const editor = setup();
	const next = random(seed);
	const start = editor.scenes.getScenes();
	const past: TScene[][] = [];
	const future: TScene[][] = [];
	const log: string[] = [];
	const fail = (message: string) => {
		throw new Error(`seed ${seed}, step ${log.length}: ${message}\nsteps:\n  ${log.join("\n  ")}`);
	};
	const expectTimeline = ({ expected, what }: { expected: TScene[]; what: string }) => {
		const actual = editor.scenes.getScenes();
		if (!sameTimeline({ actual, expected })) fail(`${what}: ${difference({ actual, expected })}`);
	};
	const expectValid = () => {
		const found = problems(editor.scenes.getScenes());
		if (found.length) fail(found.join("; "));
	};
	expectValid();
	for (let step = 0; step < STEPS; step++) {
		const roll = next();
		if (roll < 0.12 && past.length) {
			log.push("undo");
			const current = editor.scenes.getScenes();
			editor.command.undo();
			expectTimeline({ expected: past.pop()!, what: "undo did not restore the timeline before the step" });
			future.push(current);
			expectValid();
			continue;
		}
		if (roll < 0.2 && future.length) {
			log.push("redo");
			const current = editor.scenes.getScenes();
			editor.command.redo();
			expectTimeline({ expected: future.pop()!, what: "redo did not restore the timeline after the step" });
			past.push(current);
			expectValid();
			continue;
		}
		const edit = pickStep({ editor, next });
		if (!edit) continue;
		log.push(edit.name);
		const before = editor.scenes.getScenes();
		const steps = historyLength(editor);
		try {
			edit.run();
		} catch (error) {
			// A refusal is fine, as long as it changed nothing.
			if (!sameTimeline({ actual: editor.scenes.getScenes(), expected: before })) fail(`refused with "${(error as Error).message}" but changed the timeline`);
			log[log.length - 1] += " (refused)";
			continue;
		}
		const after = editor.scenes.getScenes();
		const added = historyLength(editor) - steps;
		const changed = !sameTimeline({ actual: after, expected: before });
		if (changed && added !== 1) fail(`the change made ${added} Undo steps, not one`);
		if (added === 0) continue;
		past.push(before);
		future.length = 0;
		expectValid();

		// The change travels as ops: applied to the timeline before, they give exactly this one, and back.
		const ops = diffScenes(before, after);
		const there = applyOps(before, ops);
		if (there.conflicts.length || !sameValue(there.scenes, after)) fail("its ops do not rebuild the edited timeline");
		const back = applyOps(after, invertOps(ops));
		if (back.conflicts.length || !sameValue(back.scenes, before)) fail("its inverse ops do not take it back");

		// Undo and Redo of this step restore each side exactly.
		editor.command.undo();
		expectTimeline({ expected: before, what: "undo right after the step did not restore the timeline" });
		editor.command.redo();
		expectTimeline({ expected: after, what: "redo right after undo did not restore the edited timeline" });
	}
	// Undo all the way back gives the starting timeline, and as many Redo steps give the end again.
	const finish = editor.scenes.getScenes();
	let undone = 0;
	for (; editor.command.canUndo(); undone++) editor.command.undo();
	expectTimeline({ expected: start, what: "undoing every step did not give the starting timeline" });
	for (let step = 0; step < undone; step++) editor.command.redo();
	expectTimeline({ expected: finish, what: "redoing every step did not give the edited timeline" });
	return log.length;
}

afterEach(() => EditorCore.reset());

describe("random timeline edits", () => {
	test(`${RUNS} seeded sequences of up to ${STEPS} steps keep the timeline valid and undoable`, () => {
		let steps = 0;
		for (let run = 0; run < RUNS; run++) steps += runSequence(FIRST_SEED + run);
		expect(steps).toBeGreaterThan(RUNS * STEPS * 0.5);
	});
});

// Cutting ranges out of the whole timeline (the agent's `cut` op, silence cuts), on random timelines.
describe("random range cuts", () => {
	function randomTracks(next: () => number) {
		const frames = (most: number) => FRAME * (1 + Math.floor(next() * most));
		const speed = () => [1, 1, 0.5, 2, 1.5][Math.floor(next() * 5)];
		const lane = ({ prefix, type, count }: { prefix: string; type: "video" | "audio" | "text"; count: number }) => {
			const elements: TimelineElement[] = [];
			let at = type === "video" ? 0 : frames(30) - FRAME;
			for (let index = 0; index < count; index++) {
				const id = `${prefix}${index}`;
				const duration = frames(90);
				const element = type === "text" ? text(id, 0, 0) : type === "audio" ? audio(id, 0, 0) : video(id, 0, 0);
				const rate = type === "text" ? 1 : speed();
				const trimStart = type === "text" ? 0 : frames(60) - FRAME;
				const trimEnd = type === "text" ? 0 : frames(60) - FRAME;
				elements.push({
					...element, agentId: id, startTime: at, duration, trimStart, trimEnd,
					...(type === "text" ? {} : { sourceDuration: trimStart + Math.round(duration * rate) + trimEnd, ...(rate === 1 ? {} : { retime: { rate } }) }),
				} as TimelineElement);
				at += duration + (type === "video" ? 0 : frames(20) - FRAME);
			}
			return elements;
		};
		return {
			main: { id: "t-main", name: "Main Track", type: "video", muted: false, hidden: false, elements: lane({ prefix: "v", type: "video", count: 2 + Math.floor(next() * 5) }) },
			overlay: [{ id: "t-text", name: "Text", type: "text", hidden: false, elements: lane({ prefix: "c", type: "text", count: 1 + Math.floor(next() * 8) }) }],
			audio: [{ id: "t-audio", name: "Audio", type: "audio", muted: false, elements: lane({ prefix: "a", type: "audio", count: 1 + Math.floor(next() * 4) }) }],
		} as unknown as TScene["tracks"];
	}

	const lastEnd = (tracks: TScene["tracks"]) => Math.max(0, ...tracksOf({ tracks } as TScene).flatMap((track) => (track.elements as TimelineElement[]).map(end)));
	/** What each track plays at `time`: which clip's source, and where in it. */
	const playing = ({ tracks, time }: { tracks: TScene["tracks"]; time: number }) => tracksOf({ tracks } as TScene).map((track) => {
		const element = (track.elements as TimelineElement[]).find((item) => item.startTime <= time && time < end(item));
		return element ? { name: element.name, at: element.trimStart + (time - element.startTime) * rate(element) } : null;
	});
	const samePlaying = ({ a, b }: { a: ReturnType<typeof playing>; b: ReturnType<typeof playing> }) =>
		a.length === b.length && a.every((item, index) => {
			const other = b[index];
			return item === null || other === null ? item === other : item.name === other.name && Math.abs(item.at - other.at) <= SOURCE_SLACK;
		});
	/** The timeline without ids, which a cut makes up for new parts: what plays where. */
	const shape = (tracks: TScene["tracks"]) => tracksOf({ tracks } as TScene).map((track) =>
		(track.elements as TimelineElement[]).map((element) => [element.name, element.startTime, element.duration, element.trimStart, element.trimEnd]));

	let made = 0;
	function cutAt({ tracks, start, finish }: { tracks: TScene["tracks"]; start: number; finish: number }) {
		return cutRange({ tracks, start: start as never, end: finish as never, newId: () => `part-${++made}` }).tracks;
	}

	test(`${RUNS} random timelines, cut up to 6 times each: valid, shorter by each cut, the rest plays as before`, () => {
		for (let run = 0; run < RUNS; run++) {
			const seed = FIRST_SEED + run;
			const next = random(seed * 7919);
			let tracks = randomTracks(next);
			const log: string[] = [];
			const fail = (message: string) => {
				throw new Error(`seed ${seed}, cut ${log.length}: ${message}\ncuts: ${log.join(", ")}`);
			};
			const cuts = 1 + Math.floor(next() * 6);
			for (let index = 0; index < cuts; index++) {
				const length = lastEnd(tracks);
				if (length < 3 * FRAME) break;
				const start = FRAME * Math.floor(next() * (length / FRAME - 1));
				const finish = Math.min(length, start + FRAME * (1 + Math.floor(next() * 60)));
				log.push(`[${start}, ${finish})`);
				const after = cutAt({ tracks, start, finish });
				const found = problems([{ ...scene("main", after) }]);
				const agentIds = tracksOf({ tracks: after } as TScene).flatMap((track) => (track.elements as TimelineElement[]).map((element) => element.agentId));
				if (new Set(agentIds).size !== agentIds.length) found.push(`agentIds repeat: ${agentIds.join(" ")}`);
				if (found.length) fail(found.join("; "));
				// Something plays after the cut: the timeline is exactly the cut shorter. Else it ends by the cut's start.
				if (length > finish ? lastEnd(after) !== length - (finish - start) : lastEnd(after) > start) fail(`the timeline is ${lastEnd(after)} long after cutting ${length}`);
				// Before the cut nothing changes; after it everything plays the same, earlier by the cut's length.
				for (let sample = 0; sample < 12; sample++) {
					const time = FRAME * Math.floor(next() * (length / FRAME));
					if (time >= start && time < finish) continue;
					const moved = time < start ? time : time - (finish - start);
					if (!samePlaying({ a: playing({ tracks, time }), b: playing({ tracks: after, time: moved }) })) {
						fail(`at ${time} the timeline played ${JSON.stringify(playing({ tracks, time }))}, after the cut at ${moved} it plays ${JSON.stringify(playing({ tracks: after, time: moved }))}`);
					}
				}
				tracks = after;
			}
		}
	});

	test(`${RUNS} pairs of cuts that do not overlap give the same timeline in either order`, () => {
		for (let run = 0; run < RUNS; run++) {
			const seed = FIRST_SEED + run;
			const next = random(seed * 104_729);
			const tracks = randomTracks(next);
			const length = lastEnd(tracks);
			const point = () => FRAME * Math.floor(next() * (length / FRAME));
			const [a, b, c, d] = [point(), point(), point(), point()].sort((x, y) => x - y);
			if (a === b || c === d) continue;
			const firstEarlier = cutAt({ tracks: cutAt({ tracks, start: a, finish: b }), start: c - (b - a), finish: d - (b - a) });
			const firstLater = cutAt({ tracks: cutAt({ tracks, start: c, finish: d }), start: a, finish: b });
			if (!sameValue(shape(firstEarlier), shape(firstLater))) {
				throw new Error(`seed ${seed}: cutting [${a}, ${b}) and [${c}, ${d}) depends on the order\n${JSON.stringify(shape(firstEarlier))}\n${JSON.stringify(shape(firstLater))}`);
			}
		}
	});
});
