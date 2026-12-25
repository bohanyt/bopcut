import { afterEach, expect, spyOn, test } from "bun:test";
import type { SoundEffect } from "@/sounds/types";
import { StorageService } from "./service";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

test("saved sounds that cannot be read are not replaced by the next one saved", async () => {
	const methods: string[] = [];
	globalThis.fetch = (async (_url: string, init?: RequestInit) => {
		methods.push(init?.method ?? "GET");
		return new Response(null, { status: init?.method ? 200 : 500 });
	}) as unknown as typeof fetch;
	const logged = spyOn(console, "error").mockImplementation(() => {});
	try {
		const saved = new StorageService().saveSoundEffect({ soundEffect: { id: 1, name: "Pop" } as SoundEffect });
		await expect(saved).rejects.toThrow();
		expect(methods).toEqual(["GET"]);
	} finally {
		logged.mockRestore();
	}
});

test("the first sound is saved when there is no list yet", async () => {
	const written: string[] = [];
	globalThis.fetch = (async (_url: string, init?: RequestInit) => {
		if (init?.method === "PUT") written.push(String(init.body));
		return new Response("null");
	}) as unknown as typeof fetch;
	await new StorageService().saveSoundEffect({ soundEffect: { id: 1, name: "Pop" } as SoundEffect });
	expect(JSON.parse(written[0]).sounds).toMatchObject([{ id: 1, name: "Pop" }]);
});
