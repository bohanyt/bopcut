import { expect, test } from "bun:test";
import { saveDelay, SHARED_SAVE_DELAY_MS } from "./save-manager";

test("saves go out sooner only while live sync shares the project with another open tab", () => {
	expect(saveDelay({ base: 800, syncing: true, tabs: 2 })).toBe(SHARED_SAVE_DELAY_MS);
	expect(SHARED_SAVE_DELAY_MS).toBeLessThan(800);
	// Alone, or without live sync, edits are batched for the usual delay.
	expect(saveDelay({ base: 800, syncing: true, tabs: 1 })).toBe(800);
	expect(saveDelay({ base: 800, syncing: false, tabs: 3 })).toBe(800);
	// A shorter delay asked for (tests) is never made longer.
	expect(saveDelay({ base: 50, syncing: true, tabs: 2 })).toBe(50);
});

test("the save manager asks it with the open project's sync state and the tab count", async () => {
	const source = await Bun.file(new URL("./save-manager.ts", import.meta.url)).text();
	expect(source).toContain("return saveDelay({ base: this.debounceMs, syncing, tabs: useOpenTabs.getState().count });");
});
