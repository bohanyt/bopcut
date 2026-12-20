import { afterAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { toast } from "sonner";
import { importedFileOf } from "./imported-file";
import { CONVERSION_CANCELLED } from "./processing";
import { joinedIdentity, joinSplitFiles, recordingName, type SplitImportTools } from "./split-import";
import type { SplitChoice, SplitQuestion } from "./split-question";
import type { SplitProbe } from "./split-recording";

const video = (name: string, size = 4) => new File([new Uint8Array(size)], name, { type: "video/quicktime", lastModified: 1_700_000_000_000 });
const photo = new File(["x"], "photo.png", { type: "image/png" });
/** The seconds each file starts at by its timecode, at 100 s each; files not in it are another recording of their own. */
function setup(starts: Record<string, number>, answer: SplitChoice | null = "back-to-back") {
	const asked: SplitQuestion[] = [];
	const joins: Parameters<SplitImportTools["join"]>[0][] = [];
	const tools: SplitImportTools = {
		probe: async ({ name }): Promise<SplitProbe> => (name in starts
			? {
				name, readable: true, codec: "avc", width: 1920, height: 1080, fps: 30, playable: true, duration: 100,
				timecode: `00:${String(Math.floor(starts[name] / 60)).padStart(2, "0")}:${String(starts[name] % 60).padStart(2, "0")}:00`,
			}
			: { name, readable: true, codec: "avc", width: 640, height: 360, fps: 30, playable: true, duration: 10 }),
		canConvert: async () => true,
		ask: async (question) => {
			asked.push(question);
			return answer;
		},
		join: async (options) => {
			joins.push(options);
			return new File(["joined"], `${options.name}.mp4`, { type: "video/mp4" });
		},
	};
	const run = (files: File[], more: Partial<Parameters<typeof joinSplitFiles>[0]> = {}) =>
		joinSplitFiles({ files, signal: new AbortController().signal, inMedia: () => undefined, tools, ...more });
	return { asked, joins, tools, run };
}
const names = (files: File[] | null) => files?.map(({ name }) => name);
const [a, b, c, other] = [video("cam (2).mov", 1), video("cam.mov", 2), video("cam (1).mov", 3), video("other.mov")];
const starts = { "cam.mov": 0, "cam (1).mov": 100, "cam (2).mov": 230 };

const info = spyOn(toast, "info");
const failed = spyOn(toast, "error");
beforeEach(() => {
	info.mockClear();
	failed.mockClear();
});
afterAll(() => {
	info.mockRestore();
	failed.mockRestore();
});

describe("files imported together", () => {
	test("parts of one recording become one file where the first of them stood, the rest stays", async () => {
		const { asked, joins, run } = setup(starts, "real-time");
		expect(names(await run([photo, a, other, b, c]))).toEqual(["photo.png", "cam joined.mp4", "other.mov"]);
		expect(asked).toHaveLength(1);
		expect(asked[0]).toMatchObject({ others: 2, recordings: [{ gaps: 1, longestGap: 30, outOfOrder: false }] });
		expect(names([...joins[0].files])).toEqual(["cam.mov", "cam (1).mov", "cam (2).mov"]);
		expect(joins[0].manifest).toEqual({
			parts: [{ size: 2, start: 0, duration: 100 }, { size: 3, start: 100, duration: 100 }, { size: 1, start: 230, duration: 100 }], fps: 30, realTime: true, playable: true,
		});
	});

	test("imported separately, they come in the order they were recorded", async () => {
		const { joins, run } = setup(starts, "separate");
		expect(names(await run([other, a, photo, b, c]))).toEqual(["other.mov", "cam.mov", "cam (1).mov", "cam (2).mov", "photo.png"]);
		expect(joins).toEqual([]);
	});

	test("files that are no recording are not asked about, nor anything the server could not join", async () => {
		const { asked, run, tools } = setup(starts);
		for (const files of [[a, other], [photo, a], [a]]) expect(await run(files)).toBe(files);
		const files = [a, b, c];
		expect(await run(files, { tools: { ...tools, canConvert: async () => false } })).toBe(files);
		expect(asked).toEqual([]);
	});

	test("a question called off imports nothing and says so; a closed project says nothing", async () => {
		const { run } = setup(starts, null);
		expect(await run([a, b, c])).toBeNull();
		expect(info).toHaveBeenCalledTimes(1);
		expect(await run([a, b, c], { signal: AbortSignal.abort() })).toBeNull();
		expect(info).toHaveBeenCalledTimes(1);
	});

	test("a join that fails is said and leaves its parts out; one the person stopped is not said", async () => {
		for (const [reason, said] of [["The parts did not arrive whole. Import them again.", 1], [CONVERSION_CANCELLED, 0]] as const) {
			failed.mockClear();
			const { run, tools } = setup(starts);
			const join = async () => { throw new Error(reason); };
			expect(names(await run([a, other, b, c], { tools: { ...tools, join } }))).toEqual(["other.mov"]);
			expect(failed).toHaveBeenCalledTimes(said);
		}
	});

	test("files that cannot be read for the question come in as before", async () => {
		const { run, tools } = setup(starts);
		const files = [a, b, c];
		const probe = async () => { throw new Error("gone"); };
		expect(await run(files, { tools: { ...tools, probe } })).toBe(files);
	});

	test("the same parts dropped again are the join already in Media", async () => {
		const { asked, joins, run } = setup(starts);
		const [joined] = (await run([a, b, c]))!;
		const from = importedFileOf(joined)!;
		expect(from).toEqual(joinedIdentity([b, c, a]));
		const inMedia = (file: Pick<File, "name" | "size" | "lastModified">) => (file.name === from.name && file.size === from.size ? joined : undefined);
		expect(await run([c, b, other, a], { inMedia })).toEqual([joined, other]);
		expect([asked.length, joins.length]).toEqual([1, 1]);
		// Beside a new recording: its parts are not among the files that come in as usual.
		const [first, second] = [video("b.mov", 8), video("b (1).mov", 9)];
		const both = setup({ ...starts, "b.mov": 2000, "b (1).mov": 2100 });
		expect(names(await both.run([first, a, b, photo, c, second], { inMedia }))).toEqual(["b joined.mp4", "cam joined.mp4", "photo.png"]);
		expect(both.asked).toMatchObject([{ others: 1, recordings: [{ files: [{ name: "b.mov" }, { name: "b (1).mov" }] }] }]);
	});

	test("a part that is in Media on its own is joined with the others; when all are, they were imported that way", async () => {
		const { asked, joins, run } = setup(starts);
		expect(names(await run([a, b, c], { inMedia: (file) => (file === b ? b : undefined) }))).toEqual(["cam joined.mp4"]);
		expect(names([...joins[0].files])).toEqual(["cam.mov", "cam (1).mov", "cam (2).mov"]);
		const inMedia = (file: Pick<File, "name" | "size" | "lastModified">) => [a, b, c].find((each) => each === file);
		for (const files of [[a, b, c], [a, b, c, other]]) expect(names(await run(files, { inMedia }))).toEqual(names(files));
		expect(asked).toHaveLength(1);
	});
});

test("a recording is called after its first part, without the number a copy gets", () => {
	expect(["take (3).mov", "take.final.mp4", "2026-01-05 10-00-00.mkv", "(1).mov"].map(recordingName)).toEqual(["take", "take.final", "2026-01-05 10-00-00", "(1).mov"]);
});
