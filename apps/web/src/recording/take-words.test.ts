import { beforeEach, describe, expect, test } from "bun:test";
import type { SourceWord } from "@/media/words";
import { requestTakeWords, resetTakeWords, type TakeWordsEditor, useTakeWordsStatus } from "./take-words";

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
});
