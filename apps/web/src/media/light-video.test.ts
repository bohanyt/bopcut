import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { toast } from "sonner";
import { useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";
import { lightVersionOf } from "./light-version";
import { fetchDroppedMedia } from "./web-drop-import";

const url = "https://www.youtube.com/watch?v=jNQXAC9IVRw";
const larger = { width: 1920, height: 1080, fps: 30 };
type Answer = { status?: number; body: unknown; progress?: object };
let answers: Record<string, Answer | ((signal: AbortSignal) => Promise<Answer>)>;
let asked: string[];
let shown: { kind: string; title: string; options: { description?: string; action?: { label: string; onClick: () => void } } }[];
let restore: (() => void)[];

beforeEach(() => {
	asked = [];
	shown = [];
	const spies = (["loading", "error", "info"] as const).map((kind) => spyOn(toast, kind).mockImplementation(((title: string, options: object) => {
		shown.push({ kind, title, options });
		return "id";
	}) as never));
	const dismiss = spyOn(toast, "dismiss").mockImplementation(() => "id");
	const fetching = spyOn(globalThis, "fetch").mockImplementation((async (path: string, init?: RequestInit) => {
		init?.signal?.throwIfAborted();
		if (path.startsWith("/api/agent/file")) return new Response(new Blob(["video"]));
		const request = JSON.parse(String(init?.body)) as { kind: string; quality?: string };
		const kind = request.quality ?? request.kind;
		asked.push(kind);
		const answer = answers[kind];
		const { status = 200, body, progress } = typeof answer === "function" ? await answer(init!.signal!) : answer;
		if (new Headers(init?.headers).get("accept") !== "application/x-ndjson") return Response.json(body, { status });
		return new Response(`${progress ? `${JSON.stringify({ progress })}\n` : ""}\n${JSON.stringify({ status, body })}\n`);
	}) as never);
	restore = [...spies, dismiss, fetching].map((spy) => () => spy.mockRestore());
	answers = {
		info: { body: { title: "Me at the zoo", duration: 19 } },
		light: { progress: { stage: "fetching", fraction: 0.5, bytes: 1 }, body: { path: "retrieved/a.mp4", name: "Me: at the zoo?", mime: "video/mp4", type: "video", duration: 19, larger } },
	};
});
afterEach(() => {
	for (const undo of restore) undo();
});
const drop = (link: string, signal = new AbortController().signal) => fetchDroppedMedia({ groups: [[link]], signal, kind: "drop" });
const said = (kind: string) => shown.filter((each) => each.kind === kind);

test("the link of a video gives its light copy, marked with the full version it stands for (#2053)", async () => {
	const [file] = await drop(url);
	expect([file.name, file.type, await file.text()]).toEqual(["Me at the zoo.mp4", "video/mp4", "video"]);
	expect(lightVersionOf(file)).toEqual({ url, larger });
	expect(asked.sort()).toEqual(["info", "light"]);
	// The toast has the title, then how far it is, and offers to stop.
	expect(said("loading").map(({ title }) => title)).toContain("Getting Me at the zoo…");
	expect(said("loading")[0].options.action?.label).toBe("Cancel");
	expect(said("error")).toEqual([]);
});

test("one that has no larger version is what it is", async () => {
	answers.light = { body: { path: "retrieved/a.mp4", name: "Small", duration: 19 } };
	const [file] = await drop(url);
	expect(lightVersionOf(file)).toBeUndefined();
});

test("a live stream that is still running opens Add from a link, to take a part of it (#205)", async () => {
	answers = { info: { body: { title: "Live now", live: true } }, light: (signal) => new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason))) };
	expect(await drop(url)).toEqual([]);
	expect(useAssetsPanelStore.getState().partOfLink).toBe(url);
	useAssetsPanelStore.getState().clearPartOfLink();
	expect([...said("error"), ...said("info")]).toEqual([]);
});

test("what the site refuses is said with the reason", async () => {
	answers = { info: { status: 502, body: { error: "x" } }, light: { status: 502, body: { error: "yt-dlp failed: Private video" } } };
	expect(await drop(url)).toEqual([]);
	expect(said("error").map(({ title, options }) => [title, options.description])).toEqual([
		["Could not get the video from this link", expect.stringContaining("Private video")],
	]);
});

test("a video too long to fetch whole offers to pick a part of it", async () => {
	answers.info = { body: { title: "Six hours", duration: 21_600, long: true } };
	expect(await drop(url)).toEqual([]);
	const [offer] = said("info");
	expect(offer.title).toBe("This video is too long to add whole");
	offer.options.action?.onClick();
	expect(useAssetsPanelStore.getState().partOfLink).toBe(url);
	useAssetsPanelStore.getState().clearPartOfLink();
	expect(said("error")).toEqual([]);
});

test("Cancel, or leaving the project, ends it without a word", async () => {
	answers.light = (signal) => new Promise((_resolve, reject) => {
		signal.addEventListener("abort", () => reject(signal.reason));
		said("loading")[0].options.action?.onClick();
	});
	expect(await drop(url)).toEqual([]);
	const left = new AbortController();
	answers.light = (signal) => new Promise((_resolve, reject) => {
		signal.addEventListener("abort", () => reject(signal.reason));
		left.abort();
	});
	expect(await drop(url, left.signal)).toEqual([]);
	expect([...said("error"), ...said("info")]).toEqual([]);
});

test("a page of an unknown site is asked for a video only once it is no media file, and says nothing new when it has none", async () => {
	const page = "https://example.com/story";
	answers.file = { status: 502, body: { error: "the link is not a supported image, video or sound (text/html)" } };
	expect(await drop(page)).toHaveLength(1);
	expect(asked).toEqual(["file", "info", "light"]);
	shown = [];
	answers.info = { status: 502, body: { error: "yt-dlp failed: Unsupported URL" } };
	expect(await drop(page)).toEqual([]);
	expect(said("error").map(({ title }) => title)).toEqual(["Could not add the dropped media"]);
	expect(said("error")[0].options.description).not.toContain("yt-dlp");
});
