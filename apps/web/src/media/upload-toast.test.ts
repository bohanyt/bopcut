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
	warning: spyOn(toast, "warning").mockImplementation(() => ""),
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

test("a batch's failures are summed up in its own toast, with the most common reason and the files it hit (#1630)", async () => {
	active = spies();
	const shq = "SHQ7 cannot be decoded in this browser. Convert it to VP9 WebM with alpha to keep its transparency, or to H.264 MP4 if it has none.";
	await showMediaUploadToast({ filesCount: 3, promise: async () => ({
		uploadedCount: 1, assetNames: ["a.mp4"], failed: [{ name: "b.mov", reason: shq }, { name: "c.mov", reason: shq }],
	}) });
	expect(active.warning).toHaveBeenCalledWith("1 of 3 files added. 2 could not be imported.", { id: "upload", description: `b.mov, c.mov: ${shq}` });
	expect(active.success).not.toHaveBeenCalled();
	// 150 failures make one toast, naming a few files, and count those that failed for another reason.
	const failed = Array.from({ length: 150 }, (_, index) => ({ name: `take${index}.mov`, reason: index < 149 ? shq : "The file type is not supported" }));
	await showMediaUploadToast({ filesCount: 150, promise: async () => ({ uploadedCount: 0, failed }) });
	expect(active.error).toHaveBeenCalledTimes(1);
	expect(active.error).toHaveBeenCalledWith("None of the 150 files could be imported.", {
		id: "upload", description: `take0.mov, take1.mov and 147 more: ${shq} 1 more could not be imported for other reasons.`,
	});
	expect(active.dismiss).not.toHaveBeenCalled();
});

test("a batch refused for missing FFmpeg offers Setup; one file keeps its own error toast (#1630)", async () => {
	active = spies();
	const needed = "Converting this video needs FFmpeg, which was not found. Install it, restart the editor, then import the file again.";
	await showMediaUploadToast({ filesCount: 2, promise: async () => ({ uploadedCount: 0, failed: [{ name: "a.mov", reason: needed }, { name: "b.mov", reason: needed }] }) });
	const [, options] = active.error.mock.calls[0] as unknown as [string, { action?: { label: string } }];
	expect(options.action?.label).toBe("Open Setup");
	// A single file already showed its own error: the import toast just closes.
	await showMediaUploadToast({ filesCount: 1, promise: async () => ({ uploadedCount: 0, failed: [{ name: "a.mov", reason: needed }] }) });
	expect(active.error).toHaveBeenCalledTimes(1);
	expect(active.dismiss).toHaveBeenCalledWith("upload");
});

test("a batch with reused and failed files still says which were used from Media; a cancelled conversion is no failure (#1630)", async () => {
	active = spies();
	await showMediaUploadToast({ filesCount: 2, promise: async () => ({ uploadedCount: 0, reusedNames: ["a.mp4"], failed: [{ name: "b.mov", reason: "The file type is not supported" }] }) });
	expect(active.warning).toHaveBeenCalledWith("0 of 2 files added. 1 could not be imported.", { id: "upload", description: "b.mov: The file type is not supported." });
	expect(active.info).toHaveBeenCalledWith(expect.stringContaining("a.mp4"));
	await showMediaUploadToast({ filesCount: 2, promise: async () => ({ uploadedCount: 1, assetNames: ["a.mp4"], failed: [{ name: "b.mov", reason: "The conversion was cancelled" }] }) });
	expect(active.success).toHaveBeenCalledWith("a.mp4 has been uploaded", { id: "upload" });
	expect(active.warning).toHaveBeenCalledTimes(1);
});

test("a thrown import turns the toast into an error and rethrows", async () => {
	active = spies();
	const failure = new Error("boom");
	await expect(showMediaUploadToast({ filesCount: 1, promise: async () => { throw failure; } })).rejects.toBe(failure);
	expect(active.error).toHaveBeenCalledWith(expect.any(String), { id: "upload" });
	expect(active.dismiss).not.toHaveBeenCalled();
});

test("a LUT says where it is chosen, as it is no clip and not in Media (#1809)", async () => {
	active = spies();
	await showMediaUploadToast({ filesCount: 1, promise: async () => ({ uploadedCount: 0, luts: ["film.cube"] }) });
	expect(active.success).toHaveBeenCalledWith("film.cube is in the project. Choose it in the LUT effect.", { id: "upload" });
	await showMediaUploadToast({ filesCount: 3, promise: async () => ({ uploadedCount: 1, assetNames: ["a.mp4"], luts: ["film.cube", "night.cube"] }) });
	expect(active.success).toHaveBeenLastCalledWith(expect.stringContaining("a.mp4"), { id: "upload" });
	expect(active.info).toHaveBeenLastCalledWith("2 LUTs are in the project. Choose them in the LUT effect.");
});
