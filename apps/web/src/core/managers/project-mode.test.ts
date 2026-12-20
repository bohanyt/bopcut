import { afterEach, expect, spyOn, test } from "bun:test";
import { EditorCore } from "@/core";
import { storageService } from "@/services/storage/service";
import { projectListStorage } from "@/services/storage/project-summaries";
import { projectList } from "@/project/project-list";
import { buildNewProject } from "@/project/create";
import type { ProjectMode, TProjectMetadata } from "@/project/types";
import { useTimelineStore } from "@/timeline/timeline-store";
import { t } from "@/timeline/__tests__/compound-fixtures";

const restore: Array<() => void> = [];
afterEach(() => {
	for (const undo of restore.splice(0)) undo();
	EditorCore.reset();
});
const meta = (id: string, extra: Partial<TProjectMetadata> = {}): TProjectMetadata => ({
	id, name: id, duration: t(1), createdAt: new Date(0), updatedAt: new Date(0), ...extra,
});
function spy<T extends object>(target: T, key: keyof T, implementation: (...args: never[]) => unknown) {
	const stub = spyOn(target, key as never).mockImplementation(implementation as never);
	restore.push(() => stub.mockRestore());
	return stub;
}
async function editorWith(projects: TProjectMetadata[]) {
	const editor = EditorCore.getInstance();
	editor.save.stop();
	spy(projectListStorage, "loadProjectSummaries", async () => projects);
	spy(projectListStorage, "loadArchivedProjectIds", async () => []);
	await projectList.load();
	return editor;
}

test("a new project can carry a mode, and a closed project's mode changes on its stored copy", async () => {
	expect(buildNewProject({ name: "Clip", mode: "editing" }).metadata.mode).toBe("editing");
	expect("mode" in buildNewProject({ name: "Clip" }).metadata).toBe(false);

	const editor = await editorWith([meta("a"), meta("b")]);
	spy(editor.save, "settleProject", async () => null);
	const write = spy(storageService, "setProjectMode", async ({ id, mode }: { id: string; mode: string | null }) =>
		meta(id, mode ? { mode: mode as never } : {}));
	expect(await editor.project.setProjectMode({ id: "a", mode: "creating" })).toBe(true);
	expect(write).toHaveBeenCalledWith({ id: "a", mode: "creating" });
	expect(projectList.getProjects().find(({ id }) => id === "a")?.mode).toBe("creating");
	expect(await editor.project.setProjectMode({ id: "a", mode: null })).toBe(true);
	expect("mode" in projectList.getProjects().find(({ id }) => id === "a")!).toBe(false);
});

test("the open project's mode changes in the editor and is saved by its session", async () => {
	const editor = await editorWith([]);
	const project = buildNewProject({ name: "Open" });
	editor.project.setActiveProject({ project });
	const flush = spy(editor.save, "flush", async () => true);
	const write = spy(storageService, "setProjectMode", async () => null);
	expect(await editor.project.setProjectMode({ id: project.metadata.id, mode: "generating" })).toBe(true);
	expect(editor.project.getActive().metadata.mode).toBe("generating");
	expect(flush).toHaveBeenCalledTimes(1);
	expect(write).not.toHaveBeenCalled();
});

test("a new project keeps the frame picked for it; without one the first clip still decides (#1721)", async () => {
	const editor = await editorWith([]);
	const save = spy(storageService, "saveProject", async () => undefined);
	await editor.project.createNewProject({ name: "New", mode: "editing", canvasSize: { width: 1080, height: 1920 } });
	expect(editor.project.getActive().settings).toMatchObject({ canvasSize: { width: 1080, height: 1920 }, canvasSizeMode: "preset", canvasSizeChosen: true });
	expect((save.mock.calls as unknown as [{ project: { settings: object } }][])[0][0].project.settings).toMatchObject({ canvasSize: { width: 1080, height: 1920 }, canvasSizeChosen: true });
	await editor.project.createNewProject({ name: "New", mode: "editing" });
	expect(editor.project.getActive().settings.canvasSize).toEqual({ width: 1920, height: 1080 });
	expect("canvasSizeChosen" in editor.project.getActive().settings).toBe(false);
});

test("a failed change says so and keeps the mode", async () => {
	const editor = await editorWith([meta("a", { mode: "editing" })]);
	spy(editor.save, "settleProject", async () => null);
	spy(storageService, "setProjectMode", async () => { throw new Error("Storage failed (500)"); });
	expect(await editor.project.setProjectMode({ id: "a", mode: "creating" })).toBe(false);
	expect(projectList.getProjects()[0].mode).toBe("editing");
});

test("the list can be narrowed to one mode", async () => {
	await editorWith([meta("a", { mode: "editing" }), meta("b", { mode: "creating" }), meta("c")]);
	const list = (mode?: "all" | "editing" | "creating") => projectList
		.getFilteredAndSorted({ searchQuery: "", sortOption: "name-asc", mode })
		.map(({ id }) => id);
	expect([list(), list("all"), list("editing"), list("creating")]).toEqual([["a", "b", "c"], ["a", "b", "c"], ["a"], ["b"]]);
});

test("a new Editing project closes the gaps on Main in the styles whose app does, unless ripple editing was already on (#1722)", async () => {
	const editor = await editorWith([]);
	spy(storageService, "saveProject", async () => undefined);
	const page = Object.getOwnPropertyDescriptor(globalThis, "document");
	restore.push(() => {
		if (page) Object.defineProperty(globalThis, "document", page);
		else Reflect.deleteProperty(globalThis, "document");
		useTimelineStore.setState({ rippleEditingEnabled: false });
	});
	const made = async (mode: ProjectMode | undefined, editorStyle?: string) => {
		Object.defineProperty(globalThis, "document", { configurable: true, writable: true, value: { documentElement: { lang: "en", dataset: { editorStyle } } } });
		await editor.project.createNewProject({ name: "New", mode });
		return editor.project.getActive().settings.ripplesMain;
	};
	expect([await made("editing"), await made("editing", "capcut"), await made("editing", "filmora")]).toEqual([true, true, true]);
	expect([await made("editing", "premiere"), await made("editing", "after-effects"), await made("creating"), await made(undefined)]).toEqual([undefined, undefined, undefined, undefined]);
	useTimelineStore.setState({ rippleEditingEnabled: true });
	expect(await made("editing")).toBeUndefined();
});
