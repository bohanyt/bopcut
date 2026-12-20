import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { fixture } from "@/timeline/__tests__/compound-fixtures";
import type { Candidates } from "./candidates";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { CandidatesView } = await import("./components/candidates-view");
const { closeFindMoments, useFindMoments } = await import("@/media/find-moments/store");

const dom = new Window({ url: "http://localhost:3117/" });
const globals = {
	window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, HTMLElement: dom.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true,
};
const originals = Object.keys({ ...globals, fetch: 0 }).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let root: Root | null = null;
let stored: Candidates;
const posts: unknown[] = [];

beforeAll(() => {
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
	// The candidates route, answering from `stored`.
	Object.defineProperty(globalThis, "fetch", { configurable: true, writable: true, value: async (url: string, init?: RequestInit) => {
		expect(url).toBe("/api/agent/candidates?projectId=p1");
		if (init?.method === "POST") {
			const decision = JSON.parse(String(init.body));
			posts.push(decision);
			stored = { ...stored, goals: stored.goals.map((goal) => ({ ...goal, candidates: goal.candidates.map((candidate) =>
				candidate.id === decision.candidateId ? { ...candidate, rejected: decision.action === "reject" } : candidate) })) };
		}
		return Response.json(stored);
	} });
});
afterAll(async () => {
	await dom.close();
	for (const [key, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else delete (globalThis as Record<string, unknown>)[key];
	}
});
afterEach(async () => {
	if (root) await act(async () => { root?.unmount(); });
	root = null;
	dom.document.body.innerHTML = "";
	posts.length = 0;
	EditorCore.reset();
});

async function render() {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	editor.project.setActiveProject({ project: {
		metadata: { id: "p1", name: "Part 3", createdAt: new Date(0), updatedAt: new Date(0) }, scenes, currentSceneId: "main",
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
	} as never });
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="en"><CandidatesView /></LocaleProvider>); });
	await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}
const cards = (goal: string) => [...dom.document.querySelectorAll(`[data-goal='${goal}'] > div [data-candidate]`)].map((card) => card.getAttribute("data-candidate"));

test("cards come grouped by moment in timeline order, with their reason, range and preview", async () => {
	stored = { decisions: [], recordings: [], goals: [
		{ goalId: "B01", label: "The ending", target: { start: 30 }, proposedAt: "", candidates: [{ id: "c9", title: "Sunset", path: "found/sunset.jpg", type: "image" }] },
		{ goalId: "A03", label: "The bridge", target: { start: 8, duration: 4 }, proposedAt: "", candidates: [
			{ id: "c1", title: "Bridge at dusk", why: "The line names the bridge", path: "found/bridge.mp4", type: "video", start: 12.5, end: 16 },
			{ id: "c2", title: "Wide", path: "found/wide.mp4", type: "video", start: 2, end: 9, rejected: true },
		] },
	] };
	await render();
	expect([...dom.document.querySelectorAll("[data-goal]")].map((goal) => goal.getAttribute("data-goal"))).toEqual(["A03", "B01"]);
	expect(dom.document.querySelector("[data-goal='A03'] header")?.textContent).toBe("The bridgeat 0:08");
	expect(cards("A03")).toEqual(["c1"]);
	const card = dom.document.querySelector("[data-candidate='c1']")!;
	expect(card.textContent).toContain("The line names the bridge");
	expect(card.textContent).toContain("0:12.5–0:16 · 4 s · bridge.mp4");
	expect(card.querySelector("video")?.getAttribute("src")).toBe("/api/agent/file?p=found%2Fbridge.mp4#t=12.5,16");
	expect(dom.document.querySelector("[data-candidate='c9'] img")?.getAttribute("src")).toBe("/api/agent/file?p=found%2Fsunset.jpg");
	// A rejected card waits folded away, with Restore.
	expect(dom.document.querySelector("[data-goal='A03'] details summary")?.textContent).toBe("Rejected (1)");
});

test("Reject sends the person's decision and folds the card away", async () => {
	stored = { decisions: [], recordings: [], goals: [{ goalId: "A03", label: "The bridge", target: { start: 8, duration: 4 }, proposedAt: "", candidates: [
		{ id: "c1", title: "Bridge", path: "found/bridge.mp4", type: "video", end: 4 },
		{ id: "c2", title: "Wide", path: "found/wide.mp4", type: "video", end: 4 },
	] }] };
	await render();
	const reject = [...dom.document.querySelectorAll("[data-candidate='c2'] button")].find((button) => button.textContent === "Reject") as unknown as HTMLButtonElement;
	await act(async () => { reject.click(); });
	expect(posts).toEqual([{ goalId: "A03", candidateId: "c2", action: "reject" }]);
	expect(cards("A03")).toEqual(["c1"]);
	const restore = [...dom.document.querySelectorAll("details [data-candidate='c2'] button")].find((button) => button.textContent === "Restore") as unknown as HTMLButtonElement;
	await act(async () => { restore.click(); });
	expect(posts.at(-1)).toEqual({ goalId: "A03", candidateId: "c2", action: "restore" });
	expect(cards("A03")).toEqual(["c1", "c2"]);
});

test("a recording with moments that wait has a row that opens them beside its words", async () => {
	const moment = { start: 1, end: 9, title: "Scared", by: "agent" as const };
	stored = { goals: [], decisions: [], recordings: [
		{ mediaId: "talk", proposedAt: "", moments: [{ ...moment, id: "a" }, { ...moment, id: "b", start: 20, end: 40 }, { ...moment, id: "c", state: "rejected" }] },
		{ mediaId: "done", proposedAt: "", moments: [{ ...moment, id: "d", state: "added" }] },
		{ mediaId: "deleted", proposedAt: "", moments: [{ ...moment, id: "e" }] },
	] };
	await render();
	await act(async () => { EditorCore.getInstance().media.setAssets({ assets: ["talk", "done"].map((id) => ({ id, name: `${id}.mp4`, type: "video", duration: 60 })) as never }); });
	expect([...dom.document.querySelectorAll("[data-moments-of]")].map((row) => row.textContent)).toEqual(["Moments in talk.mp4: 2 waitingOpen"]);
	expect(dom.document.body.textContent).not.toContain("No candidates yet.");
	await act(async () => { (dom.document.querySelector("[data-moments-of] button") as unknown as HTMLElement).click(); });
	expect(useFindMoments.getState()).toMatchObject({ open: { projectId: "p1", mediaId: "talk" }, view: "moments" });
	closeFindMoments();
});

test("with no candidates yet, the tab says how to get some", async () => {
	stored = { goals: [], decisions: [], recordings: [] };
	await render();
	expect(dom.document.body.textContent).toContain("No candidates yet.");
	expect([...dom.document.querySelectorAll("button")].map((button) => button.textContent)).toEqual(["Copy prompt for AI"]);
});
