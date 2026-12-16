import { describe, expect, mock, test } from "bun:test";
import { en } from "@/i18n/en";
import { id } from "@/i18n/id";
import { STYLE_TERMS } from "@/i18n/styles";
import { createTranslator } from "@/i18n/translate";
import type { SceneTracks, VideoElement } from "@/timeline";
import { startFineTrim, type FineTrim, type FineTrimKind } from "@/timeline/fine-trim";
import { mediaTime, TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { FineTrimFrames, shotsOf } = await import("@/timeline/fine-trim-frames");
const { limitText, movedText } = await import("@/timeline/fine-trim-text");
const { panelPlace, pictureLayout } = await import("@/timeline/components/fine-trim-panel");
type Shot = import("@/timeline/fine-trim-frames").Shot;

const FPS = { numerator: 30, denominator: 1 };
const FRAME = TICKS_PER_SECOND / 30;
const T = (seconds: number) => mediaTime({ ticks: Math.round(seconds * TICKS_PER_SECOND) });
const video = (name: string, start: number) => ({
	id: name, type: "video", name, mediaId: name, startTime: T(start), duration: T(2), trimStart: T(1), trimEnd: T(7), sourceDuration: T(10), params: {},
}) as VideoElement;
const tracks: SceneTracks = { main: { id: "t", name: "Main", type: "video", muted: false, hidden: false, elements: [video("A", 0), video("B", 2), video("C", 4)] }, overlay: [], audio: [] };
const trimOf = (kind: FineTrimKind) => startFineTrim({ tracks, kind, ref: { trackId: "t", elementId: "B" }, fps: FPS }) as FineTrim;
const shots = (kind: FineTrimKind, frames: number) => {
	const trim = trimOf(kind);
	return shotsOf({ trim, result: trim.at(frames) }, FRAME).map(({ cell, element, time }) => [cell, element.id, Math.round(time / FRAME)]);
};

describe("which frames meet at the cut", () => {
	test("roll: the last of the clip before and the first of the clip after", () => {
		expect(shots("roll", 0)).toEqual([["before", "A", 89], ["after", "B", 30]]);
		expect(shots("roll", 10)).toEqual([["before", "A", 99], ["after", "B", 40]]);
	});
	test("slip: the clip's own first and last; slide: both cuts, the clip's side staying the same", () => {
		expect(shots("slip", 5)).toEqual([["first", "B", 35], ["last", "B", 94]]);
		expect(shots("slide", 5)).toEqual([["before", "A", 94], ["first", "B", 30], ["last", "B", 89], ["after", "C", 35]]);
	});
});

describe("reading them while the pointer moves", () => {
	const shot = (cell: Shot["cell"], time: number, fixed = false): Shot => ({ cell, time, fixed, element: video(cell, 0) });
	function reader() {
		const reads: number[] = [];
		const shown: number[] = [];
		let finish: Array<() => void> = [];
		let rounds = 0;
		const frames = new FineTrimFrames({
			height: 100,
			read: ({ time }) => {
				reads.push(time);
				return new Promise((resolve) => finish.push(() => resolve({ source: {} as never, width: 1, height: 1 })));
			},
			onPicture: ({ time }) => shown.push(time),
			onRound: () => { rounds++; },
		});
		const done = async () => {
			const ready = finish;
			finish = [];
			for (const one of ready) one();
			await new Promise((resolve) => setTimeout(resolve, 0));
		};
		return { frames, reads, shown, done, rounds: () => rounds };
	}

	test("one round at a time: what comes during it is skipped but for the last", async () => {
		const { frames, reads, shown, done, rounds } = reader();
		for (const time of [1, 2, 3, 4]) frames.request([shot("before", time), shot("after", time + 100)]);
		expect(reads).toEqual([1, 101]);
		await done();
		expect([shown, reads]).toEqual([[1, 101], [1, 101, 4, 104]]);
		await done();
		expect([shown, rounds()]).toEqual([[1, 101, 4, 104], 2]);
	});

	test("a frame that stays the same is read once", async () => {
		const { frames, reads, done } = reader();
		frames.request([shot("before", 1), shot("first", 50, true)]);
		await done();
		frames.request([shot("before", 2), shot("first", 50, true)]);
		await done();
		expect(reads).toEqual([1, 50, 2]);
	});

	test("after the panel is gone nothing more is read or shown", async () => {
		const { frames, reads, shown, done, rounds } = reader();
		frames.request([shot("before", 1)]);
		frames.request([shot("before", 2)]);
		frames.dispose();
		await done();
		expect([reads, shown, rounds()]).toEqual([[1], [], 0]);
	});
});

describe("the panel's place and size", () => {
	test("four wide pictures fit a 390 px screen, two keep their height", () => {
		const four = pictureLayout({ aspects: [16 / 9, 16 / 9, 16 / 9, 16 / 9], screenWidth: 390 });
		expect(four.panelWidth).toBeLessThanOrEqual(390 - 16);
		expect(four.height).toBeGreaterThan(40);
		expect(pictureLayout({ aspects: [16 / 9, 16 / 9], screenWidth: 1600 }).height).toBe(120);
		expect(pictureLayout({ aspects: [9 / 16, 9 / 16], screenWidth: 390 }).panelWidth).toBeLessThanOrEqual(374);
	});
	test("it is above the row, below when there is no room, and never off the screen", () => {
		const screen = { width: 390, height: 800 };
		expect(panelPlace({ place: { x: 380, top: 600, bottom: 650 }, width: 300, height: 200, screen })).toEqual({ left: 82, bottom: 208 });
		expect(panelPlace({ place: { x: 10, top: 100, bottom: 150 }, width: 300, height: 200, screen })).toEqual({ left: 8, top: 158 });
	});
});

describe("the words", () => {
	const english = createTranslator("en");
	const indonesian = createTranslator("id");
	test("how far, in frames, and in seconds too from a second on", () => {
		const moved = (kind: FineTrimKind, frames: number, locale: "en" | "id" = "en") => movedText({ t: locale === "en" ? english : indonesian, locale, kind, frames, fps: FPS });
		expect([moved("roll", 0), moved("roll", 1), moved("slide", -5), moved("roll", 45)]).toEqual(["Not moved", "1 frame later", "5 frames earlier", "45 frames later (1.5 s)"]);
		expect([moved("slip", -1), moved("slip", 12)]).toEqual(["1 frame earlier in the recording", "12 frames later in the recording"]);
		expect([moved("roll", 45, "id"), moved("slip", -2, "id")]).toEqual(["45 frame lebih akhir (1,5 dtk)", "2 frame lebih awal di rekaman"]);
	});
	test("every limit names the clip as it sits beside the edit", () => {
		const roll = trimOf("roll");
		const said = (elementId: string, reason: "recording" | "clip" | "length" | "transition", trim = roll) => limitText({ t: english, trim, limit: { reason, elementId } });
		expect([said("A", "recording"), said("B", "length"), said("C", "clip")]).toEqual(["No more recording in the clip before", "Only one frame left of the clip after", "Stopped by “C”"]);
		expect([said("B", "recording", trimOf("slip")), said("C", "transition", trimOf("slide")), said("B", "clip", trimOf("slide"))])
			.toEqual(["No more recording in this clip", "A transition needs the rest of the clip after", "The timeline starts here"]);
		expect(limitText({ t: indonesian, trim: roll, limit: { reason: "recording", elementId: "A" } })).toBe("Rekaman klip sebelumnya sudah habis");
	});
	test("both languages have every text, with the same names in it", () => {
		const keys = Object.keys(en).filter((key) => key.startsWith("fineTrim.") || /^shortcuts\.action\.(roll|slip|slide|pointer)-tool$/.test(key)) as (keyof typeof en)[];
		expect(keys.length).toBeGreaterThan(40);
		const names = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
		for (const key of keys) {
			expect([key, names(id[key])]).toEqual([key, names(en[key])]);
			expect([key, id[key] === en[key] && !key.endsWith(".named")]).toEqual([key, false]);
		}
		expect([STYLE_TERMS.premiere.en["history.roll"], STYLE_TERMS.premiere.id["shortcuts.action.slip-tool"]]).toEqual(["Rolling Edit", "Slip Tool"]);
	});
});
