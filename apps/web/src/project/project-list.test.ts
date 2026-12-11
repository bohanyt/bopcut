import { afterEach, expect, spyOn, test } from "bun:test";
import { projectList } from "@/project/project-list";
import { projectListStorage } from "@/services/storage/project-summaries";
import type { TProjectMetadata } from "@/project/types";
import { t } from "@/timeline/__tests__/compound-fixtures";

const restore: Array<() => void> = [];
afterEach(() => {
	for (const undo of restore.splice(0)) undo();
	projectList.reset();
});
const meta = (id: string, minutes: number): TProjectMetadata => ({
	id, name: id, duration: t(1), createdAt: new Date(0), updatedAt: new Date(minutes * 60_000),
});
function stub<K extends keyof typeof projectListStorage>(key: K, value: Awaited<ReturnType<(typeof projectListStorage)[K]>> | Error) {
	const spy = spyOn(projectListStorage, key).mockImplementation((async () => {
		if (value instanceof Error) throw value;
		return value;
	}) as never);
	restore.push(() => spy.mockRestore());
	return spy;
}

async function load(archived: string[] | Error) {
	stub("loadProjectSummaries", [meta("a", 3), meta("b", 2), meta("c", 1)]);
	stub("loadArchivedProjectIds", archived);
	await projectList.load();
	return (inArchive: boolean) => projectList
		.getFilteredAndSorted({ searchQuery: "", sortOption: "updatedAt-desc", archived: inArchive })
		.map(({ id }) => id);
}

test("archived projects leave the list for their own view and come back", async () => {
	const list = await load(["b"]);
	expect([list(false), list(true), projectList.getArchivedCount()]).toEqual([["a", "c"], ["b"], 1]);
	const write = stub("setProjectsArchived", ["b", "a"]);
	expect(await projectList.setArchived({ ids: ["a"], archived: true })).toBe(true);
	expect(write).toHaveBeenCalledWith({ ids: ["a"], archived: true });
	expect([list(false), list(true)]).toEqual([["c"], ["a", "b"]]);
});

test("without the archive list every project shows, and a failed change keeps the lists as they were", async () => {
	const list = await load(new Error("Storage failed (500)"));
	expect(list(false)).toEqual(["a", "b", "c"]);
	stub("setProjectsArchived", new Error("Storage failed (500)"));
	expect(await projectList.setArchived({ ids: ["a"], archived: true })).toBe(false);
	expect([list(false), list(true)]).toEqual([["a", "b", "c"], []]);
});

test("a project list that cannot be read reports why, until a later read works", async () => {
	stub("loadArchivedProjectIds", []);
	const read = stub("loadProjectSummaries", new Error("The editor's server does not answer"));
	expect(projectList.isListed()).toBe(false);
	await projectList.load();
	expect([projectList.isListed(), projectList.getError()]).toEqual([true, "The editor's server does not answer"]);
	read.mockImplementation(async () => [meta("a", 1)]);
	await projectList.load();
	expect([projectList.getError(), projectList.getProjects().map(({ id }) => id)]).toEqual([null, ["a"]]);
});

test("deleted projects leave the list and the archived ones, and the list tells who shows it", async () => {
	const list = await load(["b"]);
	let heard = 0;
	restore.push(projectList.subscribe(() => heard++));
	projectList.removeProjects(new Set(["b", "c"]));
	expect([list(false), list(true), projectList.getArchivedCount(), heard]).toEqual([["a"], [], 0, 1]);
	// The same entry again: nothing changed, nobody is told.
	projectList.putProject(projectList.getProjects()[0]);
	expect(heard).toBe(1);
});

test("two loads at once read once, and changes made while it ran stay over what it read", async () => {
	let release = () => {};
	const stale = new Promise<void>((resolve) => { release = resolve; });
	// The read answers with copies from before the changes below.
	const read = stub("loadProjectSummaries", []).mockImplementation(async () => {
		await stale;
		return [meta("a", 1), meta("b", 1), meta("c", 1)];
	});
	stub("loadArchivedProjectIds", []);
	const first = projectList.load();
	const second = projectList.load();
	expect(read).toHaveBeenCalledTimes(1);
	// A closed project's last save, a delete and an archive land while the list is read.
	projectList.putProject({ ...meta("a", 2), name: "saved" });
	projectList.removeProjects(new Set(["b"]));
	stub("setProjectsArchived", ["c"]);
	expect(await projectList.setArchived({ ids: ["c"], archived: true })).toBe(true);
	release();
	await Promise.all([first, second]);
	const list = (archived: boolean) => projectList
		.getFilteredAndSorted({ searchQuery: "", sortOption: "name-asc", archived })
		.map(({ name }) => name);
	expect([read.mock.calls.length, list(false), list(true)]).toEqual([1, ["saved"], ["c"]]);
});

/** A read that answers `projects` and `archived` once `release` is called. */
function slowRead(projects: TProjectMetadata[], archived: string[]) {
	let release = () => {};
	const late = new Promise<void>((resolve) => { release = resolve; });
	stub("loadProjectSummaries", []).mockImplementation(async () => { await late; return projects; });
	stub("loadArchivedProjectIds", []).mockImplementation(async () => { await late; return archived; });
	return { loading: projectList.load(), release };
}
const archivedNames = () => projectList
	.getFilteredAndSorted({ searchQuery: "", sortOption: "name-asc", archived: true })
	.map(({ id }) => id);

test("a restore made while the list is read stays, and so do archives the read has of other projects", async () => {
	const projects = [meta("a", 1), meta("b", 1), meta("c", 1)];
	// The read from before the restore still has "a" archived; the one from after it has "c", which
	// another tab archived after this tab's restore was answered.
	for (const [readArchived, shown] of [[["a"], []], [["c"], ["c"]]]) {
		projectList.reset();
		const { loading, release } = slowRead(projects, readArchived);
		stub("setProjectsArchived", []);
		expect(await projectList.setArchived({ ids: ["a"], archived: false })).toBe(true);
		release();
		await loading;
		expect(archivedNames()).toEqual(shown);
	}
});

test("archived IDs that cannot be read: an archive answered during the read counts, older ones do not", async () => {
	await load(["c"]);
	expect(archivedNames()).toEqual(["c"]);
	let release = () => {};
	const late = new Promise<void>((resolve) => { release = resolve; });
	stub("loadProjectSummaries", []).mockImplementation(async () => { await late; return [meta("a", 1), meta("b", 1), meta("c", 1)]; });
	stub("loadArchivedProjectIds", new Error("Storage failed (500)"));
	const loading = projectList.load();
	// Another tab archived "b" and restored "c"; this tab's archive of "a" answers with what is archived now.
	stub("setProjectsArchived", ["a", "b"]);
	expect(await projectList.setArchived({ ids: ["a"], archived: true })).toBe(true);
	release();
	await loading;
	expect(archivedNames()).toEqual(["a", "b"]);
	// A failed read with no archive during it hides nothing: "a" and "b" could have been restored elsewhere.
	await projectList.load();
	expect(archivedNames()).toEqual([]);
});

test("a refresh while the list is read reads it again after that read, once for several calls (#1164)", async () => {
	const { loading, release } = slowRead([meta("a", 1)], []);
	const first = projectList.refresh();
	const second = projectList.refresh();
	expect(second).toBe(first);
	// Made in another tab after the first read began.
	const reads = stub("loadProjectSummaries", [meta("a", 1), meta("made", 2)]);
	reads.mockClear();
	release();
	await loading;
	await first;
	expect(reads).toHaveBeenCalledTimes(1);
	expect(projectList.getProjects().map(({ id }) => id)).toEqual(["a", "made"]);
	// With nothing running, a refresh reads at once.
	await projectList.refresh();
	expect(reads).toHaveBeenCalledTimes(2);
});

test("a refresh that cannot read the archived IDs keeps the ones it knew; a load does not (#1164)", async () => {
	await load(["c"]);
	expect(archivedNames()).toEqual(["c"]);
	stub("loadArchivedProjectIds", new Error("Storage failed (500)"));
	await projectList.refresh();
	expect(archivedNames()).toEqual(["c"]);
	await projectList.load();
	expect(archivedNames()).toEqual([]);
});

test("a thumbnail made while the list is read changes only the thumbnail of what it read", async () => {
	const { loading, release } = slowRead([{ ...meta("a", 2), name: "renamed" }], []);
	// Drawn from the metadata of before the rename; "gone" was deleted in another tab.
	projectList.putThumbnail(meta("a", 1), "a.png");
	projectList.putThumbnail(meta("gone", 1), "gone.png");
	expect(projectList.getProjects().map(({ id, thumbnail }) => [id, thumbnail])).toEqual([["gone", "gone.png"], ["a", "a.png"]]);
	release();
	await loading;
	expect(projectList.getProjects()).toEqual([{ ...meta("a", 2), name: "renamed", thumbnail: "a.png" }]);
});

test("archived IDs that do not come show every project, and the list does not wait for them", async () => {
	// The deadline's timer is kept here and run by hand (no fake timers: CI's Bun lacks them).
	const timers: { run: () => void; ms: number }[] = [];
	const later = spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void, ms: number) => {
		timers.push({ run, ms });
		return 0;
	}) as never);
	restore.push(() => later.mockRestore());
	stub("loadProjectSummaries", [meta("a", 1)]);
	stub("loadArchivedProjectIds", []).mockImplementation(() => new Promise(() => {}));
	const loading = projectList.load();
	await Promise.resolve();
	expect([projectList.isListed(), timers.map(({ ms }) => ms)]).toEqual([false, [10_000]]);
	timers[0].run();
	await loading;
	const shown = projectList.getFilteredAndSorted({ searchQuery: "", sortOption: "name-asc" }).map(({ id }) => id);
	expect([projectList.isListed(), projectList.getError(), shown]).toEqual([true, null, ["a"]]);
});

test("an archive answered after a newer read changes only its own projects (#1164)", async () => {
	await load([]);
	let answer = () => {};
	const late = new Promise<void>((resolve) => { answer = resolve; });
	stub("setProjectsArchived", []).mockImplementation(async () => { await late; return ["a"]; });
	const archiving = projectList.setArchived({ ids: ["a"], archived: true });
	// Another tab archived "b" once this archive was written; a refresh reads both before the answer comes.
	stub("loadArchivedProjectIds", ["a", "b"]);
	await projectList.refresh();
	expect(archivedNames()).toEqual(["a", "b"]);
	answer();
	expect(await archiving).toBe(true);
	expect(archivedNames()).toEqual(["a", "b"]);
});

test("an archive answered after a read that missed the archived IDs counts in full (#1164)", async () => {
	await load([]);
	let answer = () => {};
	const late = new Promise<void>((resolve) => { answer = resolve; });
	// Another tab archived "b"; this tab's archive of "a" answers with both.
	stub("setProjectsArchived", []).mockImplementation(async () => { await late; return ["a", "b"]; });
	const archiving = projectList.setArchived({ ids: ["a"], archived: true });
	stub("loadArchivedProjectIds", new Error("Storage failed (500)"));
	await projectList.refresh();
	answer();
	expect(await archiving).toBe(true);
	expect(archivedNames()).toEqual(["a", "b"]);
});

test("a refresh waiting on a read from before a reset does not read after it (#1164)", async () => {
	const { release } = slowRead([meta("a", 1)], []);
	const waiting = projectList.refresh();
	projectList.reset();
	const reads = stub("loadProjectSummaries", [meta("b", 1)]);
	reads.mockClear();
	release();
	await waiting;
	expect(reads).not.toHaveBeenCalled();
	expect(projectList.isListed()).toBe(false);
});

test("a read or an archive from before a reset changes nothing", async () => {
	stub("loadArchivedProjectIds", []);
	let release = () => {};
	const late = new Promise<void>((resolve) => { release = resolve; });
	stub("loadProjectSummaries", []).mockImplementationOnce(async () => {
		await late;
		return [meta("old", 1)];
	});
	let answer = () => {};
	const archivedLate = new Promise<void>((resolve) => { answer = resolve; });
	stub("setProjectsArchived", []).mockImplementation(async () => { await archivedLate; return ["old"]; });
	const before = projectList.load();
	const archiving = projectList.setArchived({ ids: ["old"], archived: true });
	projectList.reset();
	await projectList.load();
	release();
	answer();
	await Promise.all([before, archiving]);
	expect([projectList.isListed(), projectList.getProjects(), projectList.isArchived({ id: "old" })]).toEqual([true, [], false]);
});

test("project names sort as a person reads them, like the Media bin: Clip 2 before Clip 10, case aside", () => {
	projectList.reset();
	for (const [index, name] of ["Clip 10", "clip 3", "Clip 2", "B-roll", "aku"].entries()) projectList.putProject({ ...meta(`n${index}`, index), name });
	const names = (sortOption: "name-asc" | "name-desc") => projectList.getFilteredAndSorted({ searchQuery: "", sortOption }).map(({ name }) => name);
	expect(names("name-asc")).toEqual(["aku", "B-roll", "Clip 2", "clip 3", "Clip 10"]);
	expect(names("name-desc")).toEqual(["Clip 10", "clip 3", "Clip 2", "B-roll", "aku"]);
});
