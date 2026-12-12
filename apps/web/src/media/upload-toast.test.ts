import { afterAll, afterEach, beforeAll, expect, spyOn, test } from "bun:test";
import { toast } from "sonner";
import { showMediaUploadToast } from "./upload-toast";

const raf = Object.getOwnPropertyDescriptor(globalThis, "requestAnimationFrame");
beforeAll(() => {
	Object.defineProperty(globalThis, "requestAnimationFrame", { configurable: true, writable: true, value: (callback: () => void) => setTimeout(callback, 0) });
});
afterAll(() => {
	if (raf) Object.defineProperty(globalThis, "requestAnimationFrame", raf);
	else delete (globalThis as Record<string, unknown>).requestAnimationFrame;
});

const spies = () => ({
	loading: spyOn(toast, "loading").mockImplementation(() => "upload"),
	success: spyOn(toast, "success").mockImplementation(() => ""),
	error: spyOn(toast, "error").mockImplementation(() => ""),
	info: spyOn(toast, "info").mockImplementation(() => ""),
	dismiss: spyOn(toast, "dismiss").mockImplementation(() => ""),
});
let active: ReturnType<typeof spies> | null = null;
afterEach(() => {
	for (const spy of Object.values(active ?? {})) spy.mockRestore();
	active = null;
});

test("when every file failed (each showed its own error), the upload toast closes without a second message", async () => {
	active = spies();
	await showMediaUploadToast({ filesCount: 1, promise: async () => ({ uploadedCount: 0, assetNames: [], reusedNames: [] }) });
	expect(active.dismiss).toHaveBeenCalledWith("upload");
	expect(active.success).not.toHaveBeenCalled();
	expect(active.error).not.toHaveBeenCalled();
});

test("added and reused files still say so in the same toast", async () => {
	active = spies();
	await showMediaUploadToast({ filesCount: 2, promise: async () => ({ uploadedCount: 1, assetNames: ["a.mp4"], reusedNames: [] }) });
	expect(active.success).toHaveBeenCalledWith(expect.stringContaining("a.mp4"), { id: "upload" });
	await showMediaUploadToast({ filesCount: 1, promise: async () => ({ uploadedCount: 0, reusedNames: ["b.mp4"] }) });
	expect(active.success).toHaveBeenLastCalledWith(expect.stringContaining("b.mp4"), { id: "upload" });
	expect(active.dismiss).not.toHaveBeenCalled();
});

test("a cancelled import says so in the same toast, with how many files were added before it stopped", async () => {
	active = spies();
	await showMediaUploadToast({ filesCount: 3, promise: async () => ({ uploadedCount: 1, assetNames: ["a.mp4"], reusedNames: [], cancelled: true }) });
	expect(active.info).toHaveBeenCalledWith("Import cancelled: 1 of 3 files were added", { id: "upload" });
	await showMediaUploadToast({ filesCount: 3, promise: async () => ({ uploadedCount: 0, cancelled: true }) });
	expect(active.info).toHaveBeenLastCalledWith("Import cancelled", { id: "upload" });
	// Files that were already in Media still say so.
	await showMediaUploadToast({ filesCount: 3, promise: async () => ({ uploadedCount: 0, reusedNames: ["b.mp4"], cancelled: true }) });
	expect(active.info).toHaveBeenLastCalledWith(expect.stringContaining("b.mp4"));
	expect(active.success).not.toHaveBeenCalled();
	expect(active.dismiss).not.toHaveBeenCalled();
});

test("a thrown import turns the toast into an error and rethrows", async () => {
	active = spies();
	const failure = new Error("boom");
	await expect(showMediaUploadToast({ filesCount: 1, promise: async () => { throw failure; } })).rejects.toBe(failure);
	expect(active.error).toHaveBeenCalledWith(expect.any(String), { id: "upload" });
	expect(active.dismiss).not.toHaveBeenCalled();
});
