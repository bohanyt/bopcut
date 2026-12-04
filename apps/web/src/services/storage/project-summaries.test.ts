import { afterEach, expect, test } from "bun:test";
import { BROWSER_COPY_DONE_FOR_VERSION, BROWSER_COPY_KEY, browserProjectsToCopy } from "@/services/storage/project-summaries";

const originals = ["indexedDB", "localStorage"].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
afterEach(() => {
	for (const [key, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else delete (globalThis as Record<string, unknown>)[key];
	}
});
function browser({ databases, copied = null }: { databases: (() => Promise<{ name?: string }[]>) | undefined; copied?: string | null }) {
	Object.defineProperty(globalThis, "indexedDB", { configurable: true, writable: true, value: { databases } });
	Object.defineProperty(globalThis, "localStorage", { configurable: true, writable: true, value: { getItem: (key: string) => (key === BROWSER_COPY_KEY ? copied : null) } });
}

test("the old browser projects are copied only from a browser that still has them", async () => {
	browser({ databases: async () => [{ name: "video-editor-media-p1" }, { name: "other" }] });
	expect(await browserProjectsToCopy()).toBe(false);
	browser({ databases: async () => [{ name: "video-editor-projects" }] });
	expect(await browserProjectsToCopy()).toBe(true);
	browser({ databases: async () => [{ name: "video-editor-saved-sounds" }] });
	expect(await browserProjectsToCopy()).toBe(true);
	// Copied already, or left as this version cannot copy them: not even listed.
	for (const copied of ["1", BROWSER_COPY_DONE_FOR_VERSION]) {
		browser({ databases: async () => { throw new Error("not listed"); }, copied });
		expect(await browserProjectsToCopy()).toBe(false);
	}
	// Left by an older version: this one tries them again.
	browser({ databases: async () => [{ name: "video-editor-projects" }], copied: "v1" });
	expect(await browserProjectsToCopy()).toBe(true);
	// A browser that cannot list its databases leaves it to the copy, which looks for itself.
	browser({ databases: undefined });
	expect(await browserProjectsToCopy()).toBe(true);
});
