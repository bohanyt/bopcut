import { expect, spyOn, test } from "bun:test";
import { toast } from "sonner";
import { fetchDroppedMedia } from "./web-drop-import";

const PNG = "data:image/png;base64,iVBORw0KGgo=";
const JPEG = "data:image/jpeg;base64,/9j/4AAQ";
const BROKEN = "data:image/png;base64,***not base64***";

function toasts() {
	const loading = spyOn(toast, "loading").mockReturnValue("fetching");
	const dismiss = spyOn(toast, "dismiss").mockImplementation(() => "fetching");
	const error = spyOn(toast, "error").mockImplementation(() => "failed");
	return {
		loading, dismiss, error,
		errors: () => error.mock.calls.map(([title]) => String(title)),
		restore: () => { loading.mockRestore(); dismiss.mockRestore(); error.mockRestore(); },
	};
}

test("each dropped image is fetched on its own while a toast says so; the ones that failed are counted after (#1435)", async () => {
	const shown = toasts();
	try {
		const files = await fetchDroppedMedia({ groups: [[PNG], [BROKEN], [JPEG]], signal: new AbortController().signal, kind: "drop" });
		expect(files.map(({ type }) => type)).toEqual(["image/png", "image/jpeg"]);
		expect(shown.loading.mock.calls.map(([title]) => String(title))).toEqual(["Getting the media from the web…"]);
		expect(shown.dismiss).toHaveBeenCalledWith("fetching");
		expect(shown.errors()).toEqual(["Could not add 1 of 3 dropped items"]);
	} finally {
		shown.restore();
	}
});

test("one image: a later candidate stands in for a broken one; a paste that fails says the link failed (#1435)", async () => {
	const shown = toasts();
	try {
		const files = await fetchDroppedMedia({ groups: [[BROKEN, PNG]], signal: new AbortController().signal, kind: "drop" });
		expect(files).toHaveLength(1);
		expect(shown.errors()).toEqual([]);
		expect(await fetchDroppedMedia({ groups: [[BROKEN]], signal: new AbortController().signal, kind: "paste" })).toEqual([]);
		expect(shown.errors()).toEqual(["Could not add the pasted link"]);
		// Nothing to fetch: no toast at all.
		expect(await fetchDroppedMedia({ groups: [], signal: new AbortController().signal, kind: "drop" })).toEqual([]);
		expect(shown.loading).toHaveBeenCalledTimes(2);
	} finally {
		shown.restore();
	}
});

test("a cancelled import gives no files and says nothing failed; its toast still goes (#1435)", async () => {
	const shown = toasts();
	const cancelled = new AbortController();
	cancelled.abort();
	try {
		expect(await fetchDroppedMedia({ groups: [[PNG], [JPEG]], signal: cancelled.signal, kind: "drop" })).toEqual([]);
		expect(shown.errors()).toEqual([]);
		expect(shown.dismiss).toHaveBeenCalledWith("fetching");
	} finally {
		shown.restore();
	}
});

test("Media, a paste and the timeline fetch web media through it, Media each image of a selection (#1435)", async () => {
	const read = (path: string) => Bun.file(new URL(path, import.meta.url)).text();
	const upload = await read("./use-file-upload.ts");
	expect(upload).toContain("const groups = mediaGroupsOf(e.dataTransfer);");
	expect(upload).toContain('fetchDroppedMedia({ groups: shouldUseMultiple ? groups : groups.slice(0, 1), signal: session.signal, kind: "drop" })');
	expect(await read("./use-paste-media.ts")).toContain('files = await fetchDroppedMedia({ groups: [links], signal: session.signal, kind: "paste" });');
	expect(await read("../timeline/controllers/drag-drop-controller.ts")).toContain('const files = await fetchDroppedMedia({ groups: webGroups, signal: session.signal, kind: "drop" });');
});
