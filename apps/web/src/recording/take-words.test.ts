import { beforeEach, describe, expect, test } from "bun:test";
import type { SourceWord } from "@/media/words";
import { cancelTakeWords, requestTakeWords, resetTakeWords, wordsServiceAvailable, type TakeWordsEditor, useTakeWordsRuns, useTakeWordsStatus } from "./take-words";

function editorWith(projectId: string | null) {
	const assets: { id: string; words?: SourceWord[] }[] = [{ id: "take1" }, { id: "take2" }];
	let open = projectId;
	const editor: TakeWordsEditor = {
		media: {
			getAssets: () => assets,
			setMediaWords: ({ id, words }) => { const asset = assets.find((a) => a.id === id); if (asset) asset.words = words; },
		},
		project: { getActiveOrNull: () => (open ? { metadata: { id: open } } : null) },
	};
	return { editor, assets, close: () => { open = null; } };
}

function server({ available = true, fail = false } = {}) {
	const posts: string[] = [];
	const fetchImpl = (async (_url: string, init?: RequestInit) => {
		if (!init?.method) return Response.json({ available });
		const { mediaId } = JSON.parse(String(init.body));
		posts.push(mediaId);
		await new Promise((resolve) => setTimeout(resolve, 5));
		return fail
			? Response.json({ error: "The speech-to-text service answered 401" }, { status: 502 })
			: Response.json({ words: [{ text: "halo", start: 0.1, end: 0.4 }] });
	}) as unknown as typeof fetch;
	return { fetchImpl, posts };
}

/** A server that answers in lines, as the editor asks: each take's lines are written by the test. */
function streamingServer() {
	const posts: string[] = [];
	const write = new Map<string, (text: string) => void>();
	const end = new Map<string, () => void>();
	const encoder = new TextEncoder();
	const fetchImpl = (async (_url: string, init?: RequestInit) => {
		if (!init?.method) return Response.json({ available: true });
		const { mediaId } = JSON.parse(String(init.body));
		posts.push(`${mediaId} ${new Headers(init.headers).get("accept")}`);
		const body = new ReadableStream<Uint8Array>({
			start(controller) {
				write.set(mediaId, (text) => controller.enqueue(encoder.encode(text)));
				end.set(mediaId, () => controller.close());
				init.signal?.addEventListener("abort", () => controller.error(new DOMException("The operation was aborted.", "AbortError")));
			},
		});
		return new Response(body, { headers: { "Content-Type": "application/x-ndjson" } });
	}) as unknown as typeof fetch;
	const line = (mediaId: string, value: unknown) => write.get(mediaId)!(JSON.stringify(value) + "\n");
	return { fetchImpl, posts, write, end, line };
}

async function until(check: () => boolean) {
	for (let i = 0; i < 500 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 1));
	expect(check()).toBe(true);
}

beforeEach(() => resetTakeWords());

describe("words for a saved take", () => {
	test("are fetched one take at a time, stored for the project, and shown in the open editor", async () => {
		const { editor, assets } = editorWith("p1");
		const { fetchImpl, posts } = server();
		const stored: string[] = [];
		const store = async ({ id }: { id: string }) => { stored.push(id); };
		await Promise.all([
			requestTakeWords(editor, { projectId: "p1", mediaId: "take1", name: "Voice 1 · A01" }, { fetchImpl, store }),
			requestTakeWords(editor, { projectId: "p1", mediaId: "take2", name: "Voice 2 · A02" }, { fetchImpl, store }),
		]);
		expect(posts).toEqual(["take1", "take2"]);
		expect(stored).toEqual(["take1", "take2"]);
		expect(assets.map((asset) => asset.words?.[0]?.text)).toEqual(["halo", "halo"]);
	});

	test("nothing is sent when the server has no speech-to-text service, or the take has words", async () => {
		const { editor, assets } = editorWith("p1");
		const off = server({ available: false });
		await requestTakeWords(editor, { projectId: "p1", mediaId: "take1", name: "Voice 1" }, { fetchImpl: off.fetchImpl, store: async () => {} });
		expect(off.posts).toEqual([]);
		resetTakeWords();
		assets[0].words = [{ text: "ada", start: 0, end: 0.2 }];
		const on = server();
		await requestTakeWords(editor, { projectId: "p1", mediaId: "take1", name: "Voice 1" }, { fetchImpl: on.fetchImpl, store: async () => {} });
		expect(on.posts).toEqual([]);
	});

	test("a project closed meanwhile still gets the words stored, and a failure is reported", async () => {
		const { editor, assets, close } = editorWith("p1");
		const { fetchImpl } = server();
		const stored: string[] = [];
		const pending = requestTakeWords(editor, { projectId: "p1", mediaId: "take1", name: "Voice 1" }, { fetchImpl, store: async ({ projectId, id }) => { stored.push(`${projectId}/${id}`); } });
		close();
		await pending;
		expect(stored).toEqual(["p1/take1"]);
		expect(assets[0].words).toBeUndefined();

		const warnings: string[] = [];
		const failing = server({ fail: true });
		const { editor: other } = editorWith("p2");
		await requestTakeWords(other, { projectId: "p2", mediaId: "take2", name: "Voice 2" }, { fetchImpl: failing.fetchImpl, store: async () => {}, warn: (detail) => warnings.push(detail) });
		expect(warnings).toEqual(["The speech-to-text service answered 401"]);
	});

	test("the take shows whether its words are coming or failed; words that came clear the mark", async () => {
		const { editor } = editorWith("p1");
		const { fetchImpl, posts } = server();
		const pending = requestTakeWords(editor, { projectId: "p1", mediaId: "take1", name: "Voice 1" }, { fetchImpl, store: async () => {} });
		while (!posts.length) await new Promise((resolve) => setTimeout(resolve, 1));
		expect(useTakeWordsStatus.getState()).toEqual({ take1: "transcribing" });
		await pending;
		expect(useTakeWordsStatus.getState()).toEqual({});

		const failing = server({ fail: true });
		await requestTakeWords(editor, { projectId: "p1", mediaId: "take2", name: "Voice 2" }, { fetchImpl: failing.fetchImpl, store: async () => {}, warn: () => {} });
		expect(useTakeWordsStatus.getState()).toEqual({ take2: "failed" });

		resetTakeWords();
		const off = server({ available: false });
		await requestTakeWords(editor, { projectId: "p1", mediaId: "take2", name: "Voice 2" }, { fetchImpl: off.fetchImpl, store: async () => {} });
		expect(useTakeWordsStatus.getState()).toEqual({});
	});

	test("a key added meanwhile is found: only a yes is kept", async () => {
		resetTakeWords();
		let available = false, asked = 0;
		const fetchImpl = (async () => { asked++; return Response.json({ available }); }) as unknown as typeof fetch;
		expect(await wordsServiceAvailable(fetchImpl)).toBe(false);
		available = true;
		expect(await wordsServiceAvailable(fetchImpl)).toBe(true);
		expect(await wordsServiceAvailable(fetchImpl)).toBe(true);
		expect(asked).toBe(2);
		resetTakeWords();
	});

	test("each take that fails is reported with its name, not only the first", async () => {
		const { editor } = editorWith("p1");
		const { fetchImpl } = server({ fail: true });
		const warnings: string[] = [];
		const warn = (detail: string, take: { mediaId: string; name: string }) => warnings.push(`${take.mediaId} ${take.name}: ${detail}`);
		await Promise.all([
			requestTakeWords(editor, { projectId: "p1", mediaId: "take1", name: "Voice 1" }, { fetchImpl, store: async () => {}, warn }),
			requestTakeWords(editor, { projectId: "p1", mediaId: "take2", name: "Voice 2" }, { fetchImpl, store: async () => {}, warn }),
		]);
		expect(warnings).toEqual([
			"take1 Voice 1: The speech-to-text service answered 401",
			"take2 Voice 2: The speech-to-text service answered 401",
		]);
		expect(useTakeWordsStatus.getState()).toEqual({ take1: "failed", take2: "failed" });
	});
});

describe("a take getting its words", () => {
	test("waits its turn, then shows the part being heard, and gets its words from the last line", async () => {
		const { editor, assets } = editorWith("p1");
		const s = streamingServer();
		const pending = requestTakeWords(editor, { projectId: "p1", mediaId: "take1", name: "Stream" }, { fetchImpl: s.fetchImpl, store: async () => {} });
		expect(useTakeWordsRuns.getState()).toEqual({ take1: { name: "Stream", projectId: "p1", waiting: true } });
		await until(() => s.write.has("take1"));
		expect(s.posts).toEqual(["take1 application/x-ndjson"]);
		expect(useTakeWordsRuns.getState().take1?.waiting).toBe(false);
		s.line("take1", { part: 1, parts: 3 });
		s.line("take1", { part: 2, parts: 3 });
		await until(() => useTakeWordsRuns.getState().take1?.part === 2);
		expect(useTakeWordsRuns.getState().take1).toEqual({ name: "Stream", projectId: "p1", waiting: false, part: 2, parts: 3 });
		// The answer may come in pieces that split its line.
		const last = JSON.stringify({ words: [{ text: "halo", start: 0.1, end: 0.4 }], parts: 3, status: 200 }) + "\n";
		s.write.get("take1")!(last.slice(0, 12));
		s.write.get("take1")!(last.slice(12));
		s.end.get("take1")!();
		await pending;
		expect(assets[0].words?.[0]?.text).toBe("halo");
		expect(useTakeWordsRuns.getState()).toEqual({});
		expect(useTakeWordsStatus.getState()).toEqual({});
	});

	test("a failure in the last line marks the take failed and names it", async () => {
		const { editor } = editorWith("p1");
		const s = streamingServer();
		const warnings: string[] = [];
		const pending = requestTakeWords(editor, { projectId: "p1", mediaId: "take1", name: "Stream" }, {
			fetchImpl: s.fetchImpl, store: async () => {}, warn: (detail, take) => warnings.push(`${take.name}: ${detail}`),
		});
		await until(() => s.write.has("take1"));
		s.line("take1", { part: 1, parts: 2 });
		s.line("take1", { error: "The speech-to-text service answered 429", status: 502 });
		s.end.get("take1")!();
		await pending;
		expect(warnings).toEqual(["Stream: The speech-to-text service answered 429"]);
		expect(useTakeWordsStatus.getState()).toEqual({ take1: "failed" });
		expect(useTakeWordsRuns.getState()).toEqual({});
	});

	test("a connection that breaks while the take is heard is said for that take", async () => {
		const { editor } = editorWith("p1");
		const s = streamingServer();
		const warnings: string[] = [];
		const failing = (async (url: string, init?: RequestInit) => {
			const response = await s.fetchImpl(url, init);
			if (!init?.method) return response;
			const reader = response.body!.getReader();
			let sent = false;
			const body = new ReadableStream<Uint8Array>({
				async pull(controller) {
					if (sent) return controller.error(new TypeError("network error"));
					const { value } = await reader.read();
					if (value) controller.enqueue(value);
					sent = true;
				},
			});
			return new Response(body, { headers: response.headers });
		}) as unknown as typeof fetch;
		const pending = requestTakeWords(editor, { projectId: "p1", mediaId: "take1", name: "Stream" }, {
			fetchImpl: failing, store: async () => {}, warn: (detail, take) => warnings.push(`${take.name}: ${detail}`),
		});
		await until(() => s.write.has("take1"));
		s.line("take1", { part: 1, parts: 2 });
		await pending;
		expect(warnings).toEqual(["Stream: network error"]);
		expect(useTakeWordsStatus.getState()).toEqual({ take1: "failed" });
	});

	test("Cancel while the service is still being asked about leaves no mark and sends nothing", async () => {
		const { editor } = editorWith("p1");
		const s = streamingServer();
		let answer!: () => void;
		const asked = new Promise<void>((resolve) => { answer = resolve; });
		let asking = false;
		const slow = (async (url: string, init?: RequestInit) => {
			if (!init?.method) {
				asking = true;
				await asked;
			}
			return s.fetchImpl(url, init);
		}) as unknown as typeof fetch;
		const pending = requestTakeWords(editor, { projectId: "p1", mediaId: "take1", name: "Voice 1" }, { fetchImpl: slow, store: async () => {}, warn: () => {} });
		await until(() => asking);
		cancelTakeWords("take1");
		answer();
		await pending;
		expect(s.posts).toEqual([]);
		expect(useTakeWordsStatus.getState()).toEqual({});
		expect(useTakeWordsRuns.getState()).toEqual({});
	});

	test("Cancel stops the take being heard and the one waiting; neither is failed, and either can be asked again", async () => {
		const { editor, assets } = editorWith("p1");
		const s = streamingServer();
		const warnings: string[] = [];
		const deps = { fetchImpl: s.fetchImpl, store: async () => {}, warn: (detail: string) => { warnings.push(detail); } };
		const first = requestTakeWords(editor, { projectId: "p1", mediaId: "take1", name: "Voice 1" }, deps);
		const second = requestTakeWords(editor, { projectId: "p1", mediaId: "take2", name: "Voice 2" }, deps);
		// Asked again while it waits: the first ask goes on alone.
		await requestTakeWords(editor, { projectId: "p1", mediaId: "take2", name: "Voice 2" }, deps);
		await until(() => s.write.has("take1"));
		expect(useTakeWordsStatus.getState()).toEqual({ take1: "transcribing" });
		expect(useTakeWordsRuns.getState().take2?.waiting).toBe(true);

		cancelTakeWords("take2");
		expect(Object.keys(useTakeWordsRuns.getState())).toEqual(["take1"]);
		cancelTakeWords("take1");
		expect(useTakeWordsRuns.getState()).toEqual({});
		expect(useTakeWordsStatus.getState()).toEqual({});
		await Promise.all([first, second]);
		expect(s.posts).toEqual(["take1 application/x-ndjson"]);
		expect(warnings).toEqual([]);
		expect(useTakeWordsStatus.getState()).toEqual({});

		const again = requestTakeWords(editor, { projectId: "p1", mediaId: "take1", name: "Voice 1" }, deps);
		await until(() => s.posts.length === 2);
		s.line("take1", { words: [{ text: "lagi", start: 0, end: 0.3 }], status: 200 });
		s.end.get("take1")!();
		await again;
		expect(assets[0].words?.[0]?.text).toBe("lagi");
		expect(useTakeWordsRuns.getState()).toEqual({});
	});
});
