import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { CURRENT_PROJECT_VERSION } from "@/services/storage/migrations";
import { fixture } from "@/timeline/__tests__/compound-fixtures";
import { candidateSeconds, candidateType, cleanCandidates, goalSlot, parseProposal } from "./candidates";
import { candidatesCommand } from "./candidates-command";
import { handleCandidatesGet, handleCandidatesPost } from "./candidates-route";
import { candidatesFile, decideCandidate, proposeCandidates, readCandidates } from "./candidates-server";

let root: string, workspace: string, files: string, data: string | undefined;
beforeAll(async () => {
	root = await fs.mkdtemp(path.join(os.tmpdir(), "candidates-"));
	workspace = path.join(root, "workspace");
	files = path.join(root, "files");
	await fs.mkdir(path.join(files, "sections"), { recursive: true });
	for (const name of ["bridge.mp4", "bridge-wide.mp4", "skyline.jpg", "notes.txt"]) await fs.writeFile(path.join(files, "sections", name), "x");
	data = process.env.BOPENCUT_DATA;
	process.env.BOPENCUT_DATA = workspace;
	const project = path.join(workspace, "projects", "demo");
	await fs.mkdir(project, { recursive: true });
	const [scene] = fixture();
	await fs.writeFile(path.join(project, "project.json"), JSON.stringify({ version: CURRENT_PROJECT_VERSION,
		metadata: { id: "demo", name: "Demo", createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z" },
		scenes: [scene], currentSceneId: scene.id }));
});
afterEach(() => fs.rm(path.join(workspace, "candidates"), { recursive: true, force: true }));
afterAll(async () => {
	if (data === undefined) delete process.env.BOPENCUT_DATA;
	else process.env.BOPENCUT_DATA = data;
	await fs.rm(root, { recursive: true, force: true });
});

const proposal = (items: unknown[] = [
	{ title: "Bridge at dusk", path: "sections/bridge.mp4", why: "The script names the bridge", start: 12, end: 16 },
	{ title: "Skyline", path: "sections/skyline.jpg" },
], extra: Record<string, unknown> = {}) => ({ goalId: "A03", label: "The bridge opens", target: { start: 8, duration: 4 }, items, ...extra });

test("a proposal is checked, and an item's kind comes from its extension", () => {
	expect(candidateType("a/B.MP4")).toBe("video");
	expect(candidateType("a/b.webp")).toBe("image");
	expect(candidateType("a/b.wav")).toBe("audio");
	expect(candidateType("a/b.txt")).toBeNull();
	expect(parseProposal(proposal())).toEqual({ goalId: "A03", label: "The bridge opens", target: { start: 8, duration: 4 }, items: [
		{ title: "Bridge at dusk", path: "sections/bridge.mp4", type: "video", why: "The script names the bridge", start: 12, end: 16 },
		{ title: "Skyline", path: "sections/skyline.jpg", type: "image" },
	] });
	const error = (value: unknown) => (parseProposal(value) as { error?: string }).error;
	expect(error(proposal(undefined, { goalId: "a b" }))).toContain("goalId");
	expect(error(proposal(undefined, { label: " " }))).toContain("label");
	expect(error(proposal(undefined, { target: { start: -1 } }))).toContain("target.start");
	expect(error(proposal([]))).toContain("1 to 6");
	expect(error(proposal(Array.from({ length: 7 }, (_, index) => ({ title: `${index}`, path: "sections/bridge.mp4" }))))).toContain("1 to 6");
	expect(error(proposal([{ title: "Notes", path: "sections/notes.txt" }]))).toContain("pass type video, image or audio");
	expect(error(proposal([{ title: "Still", path: "sections/skyline.jpg", start: 1 }]))).toContain("an image has no start");
	expect(error(proposal([{ title: "Back", path: "sections/bridge.mp4", start: 5, end: 4 }]))).toContain("end must be");
	expect(parseProposal(proposal(undefined, { target: { start: 2, track: "Main", replaces: "todo-A03" } }))).toMatchObject({ target: { start: 2, track: "Main", replaces: "todo-A03" } });
	expect(error(proposal(undefined, { target: { start: 2, duration: 1, replaces: "a b" } }))).toContain("target.replaces");
	// Without the goal's length, a clip needs its end.
	expect(error(proposal([{ title: "Open", path: "sections/bridge.mp4", start: 5 }], { target: { start: 0 } }))).toContain("pass end");
});

test("how long a pick plays: the goal's length, else its range, else 5 seconds for an image", () => {
	expect(candidateSeconds({ type: "video", start: 2, end: 9 }, { start: 0, duration: 3 })).toBe(3);
	expect(candidateSeconds({ type: "video", start: 2, end: 9 }, { start: 0 })).toBe(7);
	expect(candidateSeconds({ type: "image" }, { start: 0 })).toBe(5);
	expect(goalSlot("A03")).toBe("candidate-A03");
});

test("the agent proposes files under the files root, and a goal proposed again keeps what the person rejected", async () => {
	await expect(proposeCandidates(workspace, files, "demo", proposal([{ title: "Gone", path: "sections/missing.mp4", end: 2 }])))
		.rejects.toThrow("No file at sections/missing.mp4 under AGENT_FILES_ROOT.");
	await expect(proposeCandidates(workspace, files, "demo", proposal([{ title: "Out", path: "../outside.mp4", end: 2 }]))).rejects.toThrow("No file at");
	await expect(proposeCandidates(workspace, files, "demo", { goalId: "A03" })).rejects.toThrow("label");
	expect(await readCandidates(workspace, "demo")).toEqual({ goals: [], decisions: [], recordings: [] });

	const goal = await proposeCandidates(workspace, files, "demo", proposal());
	expect(goal).toMatchObject({ goalId: "A03", label: "The bridge opens", target: { start: 8, duration: 4 } });
	const [bridge, skyline] = goal.candidates;
	expect(bridge).toMatchObject({ id: expect.stringMatching(/^[0-9a-f]{12}$/), type: "video", start: 12, end: 16 });
	expect(skyline.id).not.toBe(bridge.id);

	await decideCandidate(workspace, "demo", { goalId: "A03", candidateId: skyline.id, action: "reject" });
	// The same file and range again is the same card, still rejected; one listed twice is one card.
	const again = await proposeCandidates(workspace, files, "demo", proposal([
		{ title: "Skyline again", path: "sections/skyline.jpg" },
		{ title: "Wide", path: "sections/bridge-wide.mp4", end: 6 },
		{ title: "Wide twice", path: "sections/bridge-wide.mp4", end: 6 },
	]));
	expect(again.candidates.map(({ title, rejected }) => ({ title, rejected }))).toEqual([
		{ title: "Skyline again", rejected: true }, { title: "Wide", rejected: undefined },
	]);
	const other = await proposeCandidates(workspace, files, "demo", proposal(undefined, { goalId: "hook", label: "The hook" }));
	expect(other.candidates.every((candidate) => !candidate.rejected)).toBe(true);
	expect((await readCandidates(workspace, "demo")).goals.map(({ goalId }) => goalId)).toEqual(["A03", "hook"]);
});

test("the person's picks, rejections and restores are kept, oldest first", async () => {
	const { candidates: [bridge] } = await proposeCandidates(workspace, files, "demo", proposal());
	await decideCandidate(workspace, "demo", { goalId: "A03", candidateId: bridge.id, action: "reject" });
	expect((await readCandidates(workspace, "demo")).goals[0].candidates[0].rejected).toBe(true);
	await decideCandidate(workspace, "demo", { goalId: "A03", candidateId: bridge.id, action: "restore" });
	const after = await decideCandidate(workspace, "demo", { goalId: "A03", candidateId: bridge.id, action: "pick" });
	expect(after.goals[0].candidates[0]).not.toHaveProperty("rejected");
	expect(after.decisions.map(({ action }) => action)).toEqual(["reject", "restore", "pick"]);
	await expect(decideCandidate(workspace, "demo", { goalId: "A03", candidateId: "nope", action: "pick" })).rejects.toThrow("No such candidate");
	await expect(decideCandidate(workspace, "demo", { goalId: "A03", candidateId: bridge.id, action: "keep" })).rejects.toThrow("Pass goalId");
	// Decisions at the same time are each kept.
	await Promise.all(["reject", "restore", "reject"].map((action) => decideCandidate(workspace, "demo", { goalId: "A03", candidateId: bridge.id, action })));
	expect((await readCandidates(workspace, "demo")).decisions).toHaveLength(6);
});

test("a damaged file reads as no candidates, and malformed entries are left out", async () => {
	await fs.mkdir(path.dirname(candidatesFile(workspace, "demo")), { recursive: true });
	await fs.writeFile(candidatesFile(workspace, "demo"), "{not json");
	expect(await readCandidates(workspace, "demo")).toEqual({ goals: [], decisions: [], recordings: [] });
	const kept = { id: "a", title: "A", path: "x.mp4", type: "video" as const };
	const picked = { at: "2026-12-01T00:00:00.000Z", goalId: "ok", candidateId: "a", action: "pick" as const };
	const goal = { goalId: "ok", label: "Ok", target: { start: 1 }, proposedAt: picked.at };
	expect(cleanCandidates({ goals: [{ ...goal, candidates: [kept, { title: "no id" }, { ...kept, type: "pdf" }] }, { goalId: "bad id" }],
		decisions: [picked, { ...picked, action: "keep" }, { ...picked, at: undefined }] }))
		.toEqual({ goals: [{ ...goal, candidates: [kept] }], decisions: [picked], recordings: [] });
});

test("the editor reads the candidates and sends the person's decision over the route", async () => {
	const { candidates: [bridge] } = await proposeCandidates(workspace, files, "demo", proposal());
	const url = "http://127.0.0.1:3117/api/agent/candidates?projectId=demo";
	expect((await handleCandidatesGet(new Request("http://127.0.0.1:3117/api/agent/candidates?projectId=../x"), workspace)).status).toBe(400);
	const listed = await (await handleCandidatesGet(new Request(url), workspace)).json();
	expect(listed.goals[0].candidates[0].id).toBe(bridge.id);
	const post = (body: unknown) => handleCandidatesPost(new Request(url, { method: "POST", body: JSON.stringify(body) }), workspace);
	const rejected = await post({ goalId: "A03", candidateId: bridge.id, action: "reject" });
	expect(rejected.status).toBe(200);
	expect((await rejected.json()).goals[0].candidates[0].rejected).toBe(true);
	const wrong = await post({ goalId: "A03", candidateId: "gone", action: "pick" });
	expect(wrong.status).toBe(400);
	expect((await wrong.json()).error).toContain("No such candidate");
});

test("the CLI lists the candidates, and proposes one goal or several from a file", async () => {
	await expect(candidatesCommand({ projectId: "missing" }, workspace, files)).rejects.toThrow("No such project.");
	expect(await candidatesCommand({ projectId: "demo" }, workspace, files)).toEqual({ goals: [], decisions: [], recordings: [] });
	const file = path.join(root, "proposals.json");
	await fs.writeFile(file, JSON.stringify([proposal(), proposal([{ title: "Gone", path: "sections/missing.mp4", end: 2 }], { goalId: "B01" })]));
	await expect(candidatesCommand({ projectId: "demo", propose: file }, workspace, files))
		.rejects.toThrow("Proposal 2: No file at sections/missing.mp4 under AGENT_FILES_ROOT. (the ones before it are saved)");
	await fs.writeFile(file, JSON.stringify(proposal(undefined, { goalId: "B01" })));
	expect(await candidatesCommand({ projectId: "demo", propose: file }, workspace, files)).toEqual({ goals: [
		{ goalId: "B01", candidates: [{ id: expect.any(String), title: "Bridge at dusk" }, { id: expect.any(String), title: "Skyline" }] },
	] });
	await fs.writeFile(file, "{");
	await expect(candidatesCommand({ projectId: "demo", propose: file }, workspace, files)).rejects.toThrow("Pass --propose a JSON file");
	expect((await readCandidates(workspace, "demo")).goals.map(({ goalId }) => goalId)).toEqual(["A03", "B01"]);
});
