import { afterEach, expect, spyOn, test } from "bun:test";
import { EditorCore } from "@/core";
import { storageService } from "@/services/storage/service";
import { deserializeMetadata, projectListStorage } from "@/services/storage/project-summaries";
import { projectList } from "@/project/project-list";
import { buildNewProject } from "@/project/create";

const restore: Array<() => void> = [];
afterEach(() => {
	for (const undo of restore.splice(0)) undo();
	EditorCore.reset();
});
function spy<T extends object>(target: T, key: keyof T, implementation: (...args: never[]) => unknown) {
	const stub = spyOn(target, key as never).mockImplementation(implementation as never);
	restore.push(() => stub.mockRestore());
	return stub;
}
async function openNew({ autoNamed }: { autoNamed: boolean }) {
	const editor = EditorCore.getInstance();
	editor.save.stop();
	spy(projectListStorage, "loadProjectSummaries", async () => []);
	spy(projectListStorage, "loadArchivedProjectIds", async () => []);
	await projectList.load();
	const project = buildNewProject({ name: "New project", autoNamed });
	editor.project.setActiveProject({ project });
	return { editor, id: project.metadata.id };
}
const nameOf = (editor: ReturnType<typeof EditorCore.getInstance>) => editor.project.getActive().metadata;

test("a new project takes the name of its first media, without the extension, once (#1736)", async () => {
	const { editor, id } = await openNew({ autoNamed: true });
	const dirty = spy(editor.save, "markDirty", () => {});
	editor.project.nameAfterMedia({ projectId: id, name: "Stream highlights 12-03.mp4" });
	expect(nameOf(editor)).toMatchObject({ name: "Stream highlights 12-03" });
	expect("autoNamed" in nameOf(editor)).toBe(false);
	expect(dirty).toHaveBeenCalled();
	// The second media does not rename it.
	editor.project.nameAfterMedia({ projectId: id, name: "music.mp3" });
	expect(nameOf(editor).name).toBe("Stream highlights 12-03");
	// A name with dots keeps them; a very long one is cut.
	const other = await openNew({ autoNamed: true });
	other.editor.project.nameAfterMedia({ projectId: other.id, name: `v1.2 final ${"x".repeat(200)}.mov` });
	expect(nameOf(other.editor).name).toBe(`v1.2 final ${"x".repeat(200)}`.slice(0, 80));
	// Only a file extension is dropped, not words after a dot.
	const dotted = await openNew({ autoNamed: true });
	dotted.editor.project.nameAfterMedia({ projectId: dotted.id, name: "Patch 2.5 hype" });
	expect(nameOf(dotted.editor).name).toBe("Patch 2.5 hype");
});

test("a project named by the person, here or in another tab, or made by an agent, keeps its name", async () => {
	const renamed = await openNew({ autoNamed: true });
	spy(renamed.editor.save, "flush", async () => true);
	await renamed.editor.project.renameProject({ id: renamed.id, name: "My clip" });
	renamed.editor.project.nameAfterMedia({ projectId: renamed.id, name: "intro.mp4" });
	expect(nameOf(renamed.editor).name).toBe("My clip");

	const elsewhere = await openNew({ autoNamed: true });
	elsewhere.editor.project.showStoredName({ id: elsewhere.id, name: "From the list", was: "New project" });
	elsewhere.editor.project.nameAfterMedia({ projectId: elsewhere.id, name: "intro.mp4" });
	expect(nameOf(elsewhere.editor).name).toBe("From the list");

	const plain = await openNew({ autoNamed: false });
	plain.editor.project.nameAfterMedia({ projectId: plain.id, name: "intro.mp4" });
	expect(nameOf(plain.editor).name).toBe("New project");
});

test("the mark is saved with the project, read back only as true, and a rename on disk clears it", async () => {
	const project = buildNewProject({ name: "New project", autoNamed: true });
	let stored: unknown = null;
	spy(storageService["projectsAdapter" as never] as object, "set" as never, async ({ value }: { value: unknown }) => { stored = value; });
	await storageService.saveProject({ project });
	expect((stored as { metadata: { autoNamed?: true } }).metadata.autoNamed).toBe(true);
	const metadata = { id: "p", name: "n", duration: 0, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" };
	expect(deserializeMetadata({ ...metadata, autoNamed: true }).autoNamed).toBe(true);
	expect("autoNamed" in deserializeMetadata({ ...metadata, autoNamed: "yes" as never })).toBe(false);
	let renamedTo: { metadata: Record<string, unknown> } | null = null;
	spy(storageService["projectsAdapter" as never] as object, "update" as never, async (_id: string, change: (stored: unknown) => unknown) => {
		renamedTo = change({ ...(stored as object), version: project.version }) as never;
		return renamedTo;
	});
	await storageService.renameProject({ id: project.metadata.id, name: "Named" });
	expect(renamedTo!.metadata.name).toBe("Named");
	expect("autoNamed" in renamedTo!.metadata).toBe(false);
});

test("adding media to the project names it after the first one", async () => {
	const { editor, id } = await openNew({ autoNamed: true });
	spy(storageService, "saveMediaAsset", async () => {});
	spy(editor.save, "markDirty", () => {});
	const file = new File(["x"], "Gameplay day 3.mp4");
	expect(await editor.media.addMediaAsset({ projectId: id, asset: { name: "Gameplay day 3.mp4", type: "video", file }, ratchetFps: false })).not.toBeNull();
	expect(await editor.media.addMediaAsset({ projectId: id, asset: { name: "song.mp3", type: "audio", file }, ratchetFps: false })).not.toBeNull();
	expect(nameOf(editor).name).toBe("Gameplay day 3");
});

test("media an agent's draft imported names the project when the draft is applied, not before", async () => {
	const { editor, id } = await openNew({ autoNamed: true });
	spy(storageService, "saveMediaAsset", async () => {});
	spy(editor.save, "markDirty", () => {});
	const file = new File(["x"], "x");
	const first = await editor.media.stageMediaAsset({ projectId: id, asset: { name: "Raid night.mkv", type: "video", file } });
	const second = await editor.media.stageMediaAsset({ projectId: id, asset: { name: "song.mp3", type: "audio", file } });
	expect(nameOf(editor).name).toBe("New project");
	editor.media.publishStagedMediaAssets({ ids: [first.id, second.id] });
	expect(nameOf(editor).name).toBe("Raid night");
});
