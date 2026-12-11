import { expect, test } from "bun:test";
import { createExportChoicesStore, readExportChoices, type ExportChoices } from "./choices-store";

function memoryStorage() {
	const entries = new Map<string, string>();
	return {
		entries,
		getItem: (key: string) => entries.get(key) ?? null,
		setItem: (key: string, value: string) => { entries.set(key, value); },
		removeItem: (key: string) => { entries.delete(key); },
	};
}

const defaults: ExportChoices = { format: "mp4", quality: "very_high", includeAudio: true };

test("starts with bopcut's export defaults and writes nothing until a choice changes", () => {
	const storage = memoryStorage();
	const store = createExportChoicesStore(() => storage);
	expect(store.getState()).toMatchObject(defaults);
	expect(store.getState().size).toBeUndefined();
	expect(store.getState().loudness).toBeUndefined();
	expect(storage.entries.size).toBe(0);
});

test("the choices are back after a reload", () => {
	const storage = memoryStorage();
	const store = createExportChoicesStore(() => storage);
	store.getState().choose({ format: "webm" });
	store.getState().choose({ quality: "medium" });
	store.getState().choose({ includeAudio: false });
	store.getState().choose({ size: 2160 });
	store.getState().choose({ loudness: -14 });
	expect(JSON.parse(storage.entries.get("export-choices") ?? "{}").state)
		.toEqual({ format: "webm", quality: "medium", includeAudio: false, size: 2160, loudness: -14 });

	const reloaded = createExportChoicesStore(() => storage).getState();
	expect(reloaded).toMatchObject({ format: "webm", quality: "medium", includeAudio: false, size: 2160, loudness: -14 });

	// Back to the canvas size and the mix as it is.
	reloaded.choose({ size: undefined, loudness: undefined });
	const again = createExportChoicesStore(() => storage).getState();
	expect(again.size).toBeUndefined();
	expect(again.loudness).toBeUndefined();
	expect(again.format).toBe("webm");
});

test("a saved choice bopcut no longer offers falls back to the default, and the others stay", () => {
	expect(readExportChoices({ format: "gif", quality: "ultra", includeAudio: "yes", size: 720, loudness: -23 })).toEqual(defaults);
	expect(readExportChoices({ format: "webm", quality: "low", includeAudio: false, size: 1440, loudness: -16 }))
		.toEqual({ format: "webm", quality: "low", includeAudio: false, size: 1440, loudness: -16 });
	expect(readExportChoices({ format: "webm", size: "1080" })).toEqual({ ...defaults, format: "webm" });
	for (const saved of [undefined, null, "mp4", 7, []]) expect(readExportChoices(saved)).toEqual(defaults);

	const storage = memoryStorage();
	storage.setItem("export-choices", JSON.stringify({ state: { format: "mov", quality: "high", size: 999 }, version: 1 }));
	const stale = createExportChoicesStore(() => storage).getState();
	expect(stale).toMatchObject({ ...defaults, quality: "high" });
	expect(stale.size).toBeUndefined();
	storage.setItem("export-choices", "not json");
	const broken = createExportChoicesStore(() => storage).getState();
	expect(broken).toMatchObject(defaults);
	expect([broken.size, broken.loudness]).toEqual([undefined, undefined]);
});

test("a choice made in another tab is read again", async () => {
	const storage = memoryStorage();
	const here = createExportChoicesStore(() => storage);
	const there = createExportChoicesStore(() => storage);
	there.getState().choose({ loudness: -16 });
	expect(here.getState().loudness).toBeUndefined();
	await here.persist.rehydrate();
	expect(here.getState().loudness).toBe(-16);
	// Reading writes nothing.
	const written = storage.entries.get("export-choices");
	await here.persist.rehydrate();
	expect(storage.entries.get("export-choices")).toBe(written);
});
