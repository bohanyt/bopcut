import { afterEach, expect, mock, spyOn, test } from "bun:test";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { loadAgentAsset } = await import("./asset-loading");

const realFetch = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = realFetch;
	EditorCore.reset();
});

test("a draft's sound from Openverse keeps its licence, credit, title and page in its media item (#1712)", async () => {
	const credit = { license: "CC BY 4.0", creator: "Kinoton", attributionRequired: true, shareAlike: false, credit: '"Deep Whoosh" by Kinoton, CC BY 4.0' };
	const pageUrl = "https://freesound.org/people/Kinoton/sounds/351256";
	globalThis.fetch = (async (url: string) => {
		if (url === "/api/agent/sfx") return Response.json({ path: "sfx/openverse/whoosh.m4a", name: "Deep Whoosh", source: "openverse", pageUrl, credit, cached: true });
		return new Response(new Blob([new Uint8Array(4)], { type: "audio/mp4" }));
	}) as unknown as typeof fetch;
	const media = EditorCore.getInstance().media;
	const imported = spyOn(media, "importFile").mockResolvedValue({ id: "whoosh", type: "audio", name: "Deep Whoosh", duration: 1 } as never);
	const loaded = await loadAgentAsset({ session: { projectId: "p", signal: new AbortController().signal } as never, asset: { sfx: "deep whoosh", type: "audio", name: "" } as never });
	expect(loaded.sfx).toMatchObject({ credit });
	expect(imported.mock.calls[0][0]).toMatchObject({ name: "Deep Whoosh", credit: { ...credit, title: "Deep Whoosh", pageUrl } });
	// A sound with no licence to keep (a library file) has none.
	globalThis.fetch = (async (url: string) => {
		if (url === "/api/agent/sfx") return Response.json({ path: "sfx/library/boom.wav", name: "Boom", source: "library", cached: true });
		return new Response(new Blob([new Uint8Array(4)], { type: "audio/wav" }));
	}) as unknown as typeof fetch;
	await loadAgentAsset({ session: { projectId: "p", signal: new AbortController().signal } as never, asset: { sfx: "boom", type: "audio", name: "" } as never });
	expect(imported.mock.calls[1][0]).not.toHaveProperty("credit");
});
