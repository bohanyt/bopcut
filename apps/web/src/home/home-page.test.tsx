import { afterAll, afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { StrictMode, act } from "react";
import type { Root } from "react-dom/client";
import type { Inbox } from "@/agent/inbox-types";
import type { AccountsStatus, CookieCheck, SpeechCheck } from "@/accounts/types";
import { toast } from "sonner";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {},
	initializeGpuRenderer: async () => {},
	isGpuAvailable: () => false,
}));
// Release notes come from generated content; the home page only shows them.
const pushed: string[] = [];
mock.module("next/navigation", () => ({ useRouter: () => ({ push: (href: string) => { pushed.push(href); }, replace: () => {}, prefetch: () => {} }), redirect: () => {} }));
// Loaded before the globals below: some modules choose their code by the presence of a document.
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { TooltipProvider } = await import("@/components/ui/tooltip");
const { HomePage } = await import("./home-page");
const { en } = await import("@/i18n/en");
const { id } = await import("@/i18n/id");
const { useProjectsStore } = await import("./projects-store");
const { projectList } = await import("@/project/project-list");
const { projectListStorage } = await import("@/services/storage/project-summaries");

const dom = new Window({ url: "http://127.0.0.1:3000/" });
const globals = {
	window: dom,
	document: dom.document,
	navigator: dom.navigator,
	location: dom.location,
	history: dom.history,
	Node: dom.Node,
	HTMLElement: dom.HTMLElement,
	HTMLInputElement: dom.HTMLInputElement,
	KeyboardEvent: dom.KeyboardEvent,
	requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
	cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
	getComputedStyle: dom.getComputedStyle.bind(dom),
	localStorage: dom.localStorage,
	IS_REACT_ACT_ENVIRONMENT: true,
};
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
const originalFetch = globalThis.fetch;
let root: Root | null = null;
let inbox: Inbox = { bundle: null, drafts: [] };
const noSpeech: AccountsStatus["speech"] = { key: "none", service: null, hint: null, language: null, languageSource: "none" };
let accounts: AccountsStatus = { cookies: { browser: null, source: "none" }, speech: noSpeech };
let check: CookieCheck = { ok: false, error: "not set" };
let speechCheck: SpeechCheck = { ok: true };
const readySetup = {
	platform: "win32",
	ffmpeg: { found: true, version: "7.1", command: "ffmpeg" },
	ytdlp: { found: true, version: "2025.10.22", command: "yt-dlp" },
	cookies: { browser: null, source: "none" },
	ai: { connected: false, client: null, lastAt: null, address: "http://127.0.0.1:3000/api/mcp" },
	words: { available: false },
	ready: true,
};
let setupStatus: Record<string, unknown> = readySetup;
const posts: { url: string; body: unknown }[] = [];
const projectFiles: unknown[] = [];
let projectFileAnswer = () => Response.json({ id: "p9", name: "Trip", media: false });
const MB = 1024 * 1024;
let usage = {
	projects: [{ id: "big", name: "Big trip", bytes: 1536 * MB, versions: 3 * MB }, { id: "p1", name: "Podcast 12", bytes: 20 * MB, versions: 0 }],
	proxies: 700 * MB, frames: 40 * MB, exports: 2048 * MB, trash: 0, app: { bytes: 410 * MB, whole: true }, shared: 0, whole: true,
};
const usageReads: string[] = [];

beforeAll(() => {
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
	globalThis.fetch = (async (url: string, init?: RequestInit) => {
		if (String(url) === "/api/agent/inbox") return Response.json(inbox);
		if (String(url) === "/api/storage/usage") {
			usageReads.push(String(url));
			return Response.json(usage);
		}
		if (String(url) === "/api/proxies" && init?.method === "DELETE") {
			usage = { ...usage, proxies: 0 };
			return new Response(null, { status: 204 });
		}
		if (String(url) === "/api/storage/usage/clear") {
			posts.push({ url: String(url), body: JSON.parse(String(init?.body)) });
			usage = { ...usage, frames: 0 };
			return Response.json({ freed: 40 * MB });
		}
		if (String(url) === "/api/storage/project-file") {
			projectFiles.push(init?.body);
			return projectFileAnswer();
		}
		if (init?.method === "POST") posts.push({ url: String(url), body: JSON.parse(String(init.body)) });
		if (String(url) === "/api/agent/accounts") {
			const chosen = posts.at(-1)?.body as { cookiesFromBrowser?: string | null; speechKey?: string | null; wordsLanguage?: string | null } | undefined;
			if (init?.method === "POST" && chosen) {
				if ("cookiesFromBrowser" in chosen) accounts = { ...accounts, cookies: { browser: chosen.cookiesFromBrowser ?? null, source: "accounts" } };
				if ("speechKey" in chosen) accounts = { ...accounts, speech: { ...accounts.speech, key: chosen.speechKey ? "accounts" : "none", hint: chosen.speechKey?.slice(-4) ?? null } };
				if ("wordsLanguage" in chosen) accounts = { ...accounts, speech: { ...accounts.speech, language: chosen.wordsLanguage ?? null, languageSource: "accounts" } };
			}
			return Response.json(accounts);
		}
		if (String(url) === "/api/agent/accounts/test") return Response.json(check);
		if (String(url) === "/api/agent/accounts/test-speech") return Response.json(speechCheck);
		if (String(url) === "/api/agent/setup") return Response.json(setupStatus);
		throw new Error(`Unexpected fetch ${url}`);
	}) as typeof fetch;
});
afterAll(async () => {
	globalThis.fetch = originalFetch;
	await dom.close();
	for (const [key, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else delete (globalThis as Record<string, unknown>)[key];
	}
});
const spies: { mockRestore: () => void }[] = [];
afterEach(async () => {
	await act(async () => { root?.unmount(); });
	root = null;
	dom.document.body.innerHTML = "";
	for (const spy of spies.splice(0)) spy.mockRestore();
	EditorCore.reset();
});
function spy<T extends object>(target: T, key: keyof T, implementation: (...args: never[]) => unknown) {
	const stub = spyOn(target, key as never).mockImplementation(implementation as never);
	spies.push(stub);
	return stub;
}

const project = { id: "p1", name: "Podcast 12", duration: 0, createdAt: new Date(0), updatedAt: new Date(0) };
const bundle = { rev: "r".repeat(64), modifiedAt: "2026-11-27T01:00:00.000Z", name: "Interview cut", assets: 2, items: 5, width: 1080, height: 1920 };
const draft = { rev: "d1", modifiedAt: "2026-11-27T02:00:00.000Z", projectId: "p1", label: "Tighten the intro", ops: 3 };

/** The inbox answer, and the tab panels' animation frames. */
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });

/** Shows the home page at `url`, listing the stored `projects` (`archived`: those archived; `listing`: a read still running). */
async function show(url: string, { projects = [project], archived = [], listing }: { projects?: object[]; archived?: string[]; listing?: Promise<never> } = {}) {
	dom.happyDOM.setURL(url);
	projectList.reset();
	spy(projectListStorage, "loadProjectSummaries", () => listing ?? Promise.resolve(projects));
	spy(projectListStorage, "loadArchivedProjectIds", async () => archived);
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => {
		root?.render(<LocaleProvider initialLocale="en"><TooltipProvider><HomePage /></TooltipProvider></LocaleProvider>);
	});
	await settle();
}
const tab = (name: RegExp) => [...dom.document.querySelectorAll("[role='tab']")].find((node) => name.test(node.textContent ?? "")) as unknown as HTMLElement;
const panel = (trigger: HTMLElement) => dom.document.getElementById(trigger.getAttribute("aria-controls") ?? "") as unknown as HTMLElement;
const text = () => dom.document.body.textContent ?? "";
// A button can carry a short and a long label, one per screen size.
const button = (label: string) => [...dom.document.querySelectorAll("button")].find((node) => node.textContent?.includes(label)) ?? null;
const link = (label: string) => [...dom.document.querySelectorAll("a")].find((node) => node.textContent === label) ?? null;

test("a link to the agent's tab shows the bundle to import and the draft, with a link to its project", async () => {
	inbox = { bundle, drafts: [draft] };
	await show("http://127.0.0.1:3000/?tab=agent");
	const agent = tab(/From the agent/);
	expect(agent.getAttribute("aria-selected")).toBe("true");
	expect(agent.getAttribute("aria-label")).toBe("From the agent, 2 waiting");
	expect(text()).toContain("Interview cut");
	expect(text()).toContain("Files: 2 · Clips: 5 · 1080×1920");
	expect(button("Import as a project")).not.toBeNull();
	expect(text()).toContain("Tighten the intro");
	expect(text()).toContain("For Podcast 12");
	expect(text()).toContain("Changes: 3");
	expect(link("Open project")?.getAttribute("href")).toBe("/editor/p1");
	// The projects' controls belong to the Projects tab.
	expect(button("New project")).toBeNull();
});

test("on a narrow phone the header buttons wrap below the tabs instead of cutting off Setup", async () => {
	inbox = { bundle: null, drafts: [] };
	await show("http://127.0.0.1:3000/");
	// Layout is not measured here (happy-dom); in Chromium at 412 px all three tabs fit beside the
	// buttons, and at 360 px the buttons go to a row below with every tab whole.
	const tabs = dom.document.querySelector("[role='tablist']")!;
	const row = tabs.parentElement!.parentElement!;
	expect(row.className.split(" ")).toEqual(expect.arrayContaining(["flex-wrap", "min-h-16"]));
	expect(row.className.split(" ")).not.toContain("h-16");
	expect(row.lastElementChild!.className.split(" ")).toContain("ml-auto");
	const language = dom.document.querySelector("[data-language-switch]")!;
	expect(language.getAttribute("aria-label")).toBe("Language");
	expect(language.querySelector("span")?.className).toBe("hidden sm:inline");
});

test("the arrow keys switch tabs without losing focus, and the address follows", async () => {
	inbox = { bundle: null, drafts: [] };
	await show("http://127.0.0.1:3000/?tab=agent");
	const agent = tab(/From the agent/);
	await act(async () => { agent.focus(); });
	// The tabs move focus on the next task.
	await act(async () => { agent.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }) as never); });
	await settle();
	const projects = tab(/^Projects$/);
	expect(projects.getAttribute("aria-selected")).toBe("true");
	expect(dom.document.activeElement as unknown).toBe(projects);
	expect(dom.location.search).toBe("");
	// Both panels stay mounted; the other one is hidden.
	expect([panel(projects).hidden, panel(tab(/From the agent/)).hidden]).toEqual([false, true]);
	expect(button("New project")).not.toBeNull();
	await act(async () => { projects.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }) as never); });
	await settle();
	expect(tab(/From the agent/).getAttribute("aria-selected")).toBe("true");
	expect(dom.document.activeElement as unknown).toBe(tab(/From the agent/));
	expect(dom.location.search).toBe("?tab=agent");
});

test("a draft for a missing project or for no project has no link, and an empty inbox says so", async () => {
	inbox = { bundle: null, drafts: [{ ...draft, projectId: "gone" }] };
	await show("http://127.0.0.1:3000/?tab=agent");
	expect(text()).toContain("For a project that is not on this computer (gone).");
	expect(link("Open project")).toBeNull();
	expect(tab(/From the agent/).getAttribute("aria-label")).toBe("From the agent, 1 waiting");

	// The inbox is read again when the page is shown again.
	const refresh = async (next: Inbox) => {
		inbox = next;
		await act(async () => { dom.document.dispatchEvent(new dom.Event("visibilitychange")); });
		await act(async () => {});
	};
	await refresh({ bundle: null, drafts: [{ ...draft, projectId: null }] });
	expect(text()).toContain("Not tied to a project: it applies to the next project you open.");
	expect(link("Open project")).toBeNull();

	await refresh({ bundle: null, drafts: [] });
	expect(text()).toContain("Nothing new from the agent");
	expect(tab(/From the agent/).getAttribute("aria-label")).toBeNull();
});

test("until what bopcut needs is there, the home page opens on Setup; skipping it is remembered", async () => {
	dom.localStorage.clear();
	setupStatus = { ...readySetup, ytdlp: { found: false, command: "yt-dlp", error: "not found" }, ready: false };
	try {
		await show("http://127.0.0.1:3000/");
		await settle();
		expect(tab(/^Setup$/).getAttribute("aria-selected")).toBe("true");
		expect(text()).toContain("A few things are missing.");
		expect(text()).toContain("winget install yt-dlp.yt-dlp");
		expect(text()).toContain("http://127.0.0.1:3000/api/mcp");
		await act(async () => { button("Skip for now")!.dispatchEvent(new dom.MouseEvent("click", { bubbles: true }) as never); });
		await settle();
		expect(tab(/^Projects$/).getAttribute("aria-selected")).toBe("true");
		expect(dom.localStorage.getItem("bopcut.setupSkipped")).toBe("1");
		await act(async () => { root?.unmount(); });
		await show("http://127.0.0.1:3000/");
		expect(tab(/^Projects$/).getAttribute("aria-selected")).toBe("true");
	} finally {
		setupStatus = readySetup;
		dom.localStorage.clear();
	}
});

test("no text sends the person to the Accounts tab, which is called Setup now", () => {
	const named = Object.entries({ ...en, ...Object.fromEntries(Object.entries(id).map(([key, text]) => [`${key} (id)`, text])) })
		.filter(([, text]) => /\bAccounts\b/.test(String(text)));
	expect(named).toEqual([]);
	expect(en["captions.languageAccounts"]).toContain(en["home.setupTab"]);
	expect(id["captions.languageAccounts"]).toContain(id["home.setupTab"]);
});

test("the old link to the Accounts tab opens Setup; with everything there it says so", async () => {
	await show("http://127.0.0.1:3000/?tab=accounts");
	await settle();
	expect(tab(/^Setup$/).getAttribute("aria-selected")).toBe("true");
	expect(text()).toContain("Everything bopcut needs is on this computer.");
	expect(text()).toContain("Found, version 7.1.");
});

test("the Setup tab chooses the cookie browser and tests it", async () => {
	accounts = { cookies: { browser: "chrome", source: "env" }, speech: noSpeech };
	posts.length = 0;
	await show("http://127.0.0.1:3000/?tab=accounts");
	await settle();
	const select = dom.document.querySelector("select[aria-label='Browser for cookies']") as unknown as HTMLSelectElement;
	expect(select.selectedOptions[0]?.textContent).toBe("Chrome (from .env.local)");
	expect(text()).toContain("Firefox works best.");

	check = { ok: true, browser: "chrome", cookies: 12, undecrypted: 3 };
	await act(async () => { button("Test")!.dispatchEvent(new dom.MouseEvent("click", { bubbles: true }) as never); });
	await settle();
	expect(text()).toContain("Read 12 cookies from Chrome. 3 more could not be decrypted, so some sites may still ask for a login.");

	// Choosing saves at once; the old result goes.
	await act(async () => {
		select.value = "firefox";
		select.dispatchEvent(new dom.Event("change", { bubbles: true }) as never);
	});
	await settle();
	expect(posts).toEqual([
		{ url: "/api/agent/accounts/test", body: {} },
		{ url: "/api/agent/accounts", body: { cookiesFromBrowser: "firefox" } },
	]);
	expect(select.value).toBe("firefox");
	expect([...select.options].some((option) => option.textContent?.includes(".env.local"))).toBe(false);
	expect(text()).not.toContain("Read 12 cookies");

	check = { ok: false, error: "could not find firefox cookies database" };
	await act(async () => { button("Test")!.dispatchEvent(new dom.MouseEvent("click", { bubbles: true }) as never); });
	await settle();
	expect(text()).toContain("The cookies could not be read");
	expect(text()).toContain("could not find firefox cookies database");

	// None: nothing to test.
	await act(async () => {
		select.value = "";
		select.dispatchEvent(new dom.Event("change", { bubbles: true }) as never);
	});
	await settle();
	expect(posts.at(-1)).toEqual({ url: "/api/agent/accounts", body: { cookiesFromBrowser: null } });
	expect(button("Test")?.disabled).toBe(true);
});

test("the Setup tab says when a speech service on this computer is in use, and tests it without a key", async () => {
	accounts = { cookies: { browser: null, source: "none" }, speech: { key: "none", service: null, local: true, hint: null, language: null, languageSource: "none" } };
	await show("http://127.0.0.1:3000/?tab=accounts");
	await settle();
	expect(text()).toContain("The speech-to-text service on this computer is in use.");
	expect(text()).not.toContain("No key yet.");
	expect([...dom.document.querySelectorAll("form button")].find((found) => found.textContent === "Test")?.hasAttribute("disabled")).toBe(false);
});

test("the Setup tab saves a speech-to-text key without showing it, tests it and chooses the language", async () => {
	accounts = { cookies: { browser: null, source: "none" }, speech: { key: "env", service: "groq", hint: "ab12", language: "id", languageSource: "env" } };
	posts.length = 0;
	await show("http://127.0.0.1:3000/?tab=accounts");
	await settle();
	expect(text()).toContain("The key from .env.local is in use, ending in ab12.");
	expect(text()).toContain("It is a Groq key.");
	// A key of any of the three will do, each with a link to where it is made.
	expect([...dom.document.querySelectorAll("a[target=_blank]")].map((link) => link.textContent)).toEqual(expect.arrayContaining(["Groq", "OpenRouter", "Google"]));
	const language = dom.document.querySelector("label select") as unknown as HTMLSelectElement;
	expect(language.selectedOptions[0]?.textContent).toBe("Indonesian (from .env.local)");

	const input = dom.document.querySelector("input[aria-label='Speech-to-text key']") as unknown as HTMLInputElement;
	expect(input.type).toBe("password");
	await act(async () => {
		Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, "value")!.set!.call(input, " fake-secretvalue9876 ");
		input.dispatchEvent(new dom.Event("input", { bubbles: true }) as never);
	});
	await act(async () => { button("Save key")!.dispatchEvent(new dom.MouseEvent("click", { bubbles: true }) as never); });
	await settle();
	expect(posts.at(-1)).toEqual({ url: "/api/agent/accounts", body: { speechKey: "fake-secretvalue9876" } });
	expect(text()).toContain("A key saved here is in use, ending in 9876.");
	expect(input.value).toBe("");
	expect(text()).not.toContain("secretvalue");

	const speechTest = [...dom.document.querySelectorAll("button")].filter((node) => node.textContent === "Test").at(-1)!;
	speechCheck = { ok: false, error: "The service refused the key." };
	await act(async () => { speechTest.dispatchEvent(new dom.MouseEvent("click", { bubbles: true }) as never); });
	await settle();
	expect(posts.at(-1)).toEqual({ url: "/api/agent/accounts/test-speech", body: {} });
	expect(text()).toContain("The key did not work");

	await act(async () => {
		language.value = "";
		language.dispatchEvent(new dom.Event("change", { bubbles: true }) as never);
	});
	await settle();
	expect(posts.at(-1)).toEqual({ url: "/api/agent/accounts", body: { wordsLanguage: null } });
	expect(language.selectedOptions[0]?.textContent).toBe("Detect it");

	await act(async () => { button("Remove key")!.dispatchEvent(new dom.MouseEvent("click", { bubbles: true }) as never); });
	await settle();
	expect(posts.at(-1)).toEqual({ url: "/api/agent/accounts", body: { speechKey: null } });
	expect(text()).toContain("No key yet.");
	speechCheck = { ok: true };
});

test("archived projects have their own view, and a selection there restores them", async () => {
	inbox = { bundle: null, drafts: [] };
	await show("http://127.0.0.1:3000/", { projects: [project, { ...project, id: "old", name: "Old cut" }], archived: ["old"] });
	const archive = spy(projectListStorage, "setProjectsArchived", async () => []);
	expect(text()).toContain("Podcast 12");
	expect(text()).not.toContain("Old cut");

	await act(async () => { button("Archived (1)")!.click(); });
	expect(text()).toContain("Old cut");
	expect(text()).not.toContain("Podcast 12");
	const select = dom.document.querySelector("[aria-label='Select Old cut']") as unknown as HTMLElement;
	await act(async () => { select.click(); });
	await act(async () => { (dom.document.querySelector("button[aria-label='Restore']") as unknown as HTMLElement).click(); });
	expect(archive).toHaveBeenCalledWith({ ids: ["old"], archived: false });

	await act(async () => { button("All projects")!.click(); });
	expect(text()).toContain("Podcast 12");
});

test("projects show their mode, and the list can show one mode", async () => {
	inbox = { bundle: null, drafts: [] };
	const clip = { ...project, id: "clip", name: "Stream clip", duration: 0, mode: "editing" as const };
	const story = { ...project, id: "story", name: "Explainer", duration: 0, mode: "creating" as const };
	await show("http://127.0.0.1:3000/", { projects: [clip, story] });
	const filter = dom.document.querySelector("[role='group'][aria-label='Show projects by mode']")!;
	expect([...filter.querySelectorAll("button")].map((node) => node.textContent)).toEqual(["All", "Editing", "Creating"]);
	expect(text()).toContain("Stream clip");
	expect(text()).toContain("Explainer");
	await act(async () => { ([...filter.querySelectorAll("button")].find((node) => node.textContent === "Creating") as unknown as HTMLElement).click(); });
	expect(text()).toContain("Explainer");
	expect(text()).not.toContain("Stream clip");
	await act(async () => { ([...filter.querySelectorAll("button")].find((node) => node.textContent === "All") as unknown as HTMLElement).click(); });
	expect(text()).toContain("Stream clip");
});

test("a project with a 3D scene says so in the grid and in the list", async () => {
	inbox = { bundle: null, drafts: [] };
	await show("http://127.0.0.1:3000/", { projects: [{ ...project, id: "flat", name: "Flat" }, { ...project, id: "deep", name: "Deep", has3dScene: true }] });
	const badges = () => dom.document.querySelectorAll("[data-3d-badge]").length;
	expect(badges()).toBe(1);
	await act(async () => { useProjectsStore.getState().setViewMode({ viewMode: "list" }); });
	expect(badges()).toBe(1);
	useProjectsStore.getState().setViewMode({ viewMode: "grid" });
});

describe("the projects list when nothing shows", () => {
	afterEach(() => {
		const store = useProjectsStore.getState();
		store.setModeFilter({ modeFilter: "all" });
		store.setShowArchived({ showArchived: false });
		store.setViewMode({ viewMode: "grid" });
	});

	test("with every project archived, it says so and opens the archive", async () => {
		inbox = { bundle: null, drafts: [] };
		await show("http://127.0.0.1:3000/", { projects: [{ ...project, id: "old", name: "Old cut" }], archived: ["old"] });
		expect(text()).toContain("All your projects are archived");
		expect(text()).not.toContain("Clear search");
		await act(async () => { button("Show archived projects")!.click(); });
		expect(text()).toContain("Old cut");
	});

	test("with a mode chosen that no shown project has, it offers every mode again", async () => {
		inbox = { bundle: null, drafts: [] };
		const clip = { ...project, id: "clip", name: "Stream clip", duration: 0, mode: "editing" as const };
		const story = { ...project, id: "story", name: "Explainer", duration: 0, mode: "creating" as const };
		// The only project of that mode is archived.
		await show("http://127.0.0.1:3000/", { projects: [clip, story], archived: ["story"] });
		const filter = dom.document.querySelector("[role='group'][aria-label='Show projects by mode']")!;
		await act(async () => { ([...filter.querySelectorAll("button")].find((node) => node.textContent === "Creating") as unknown as HTMLElement).click(); });
		expect(text()).toContain("No projects in this mode");
		await act(async () => { button("Show all modes")!.click(); });
		expect(text()).toContain("Stream clip");
	});

	test("while loading in list view, the placeholder is rows, not cards", async () => {
		inbox = { bundle: null, drafts: [] };
		useProjectsStore.getState().setViewMode({ viewMode: "list" });
		await show("http://127.0.0.1:3000/", { listing: new Promise<never>(() => {}) });
		expect(dom.document.querySelector("[data-skeleton='list']")).not.toBeNull();
		expect(dom.document.querySelector("[data-skeleton='grid']")).toBeNull();
	});
});

test("a project's date follows the sort: the last change, or the creation date when sorted by it", async () => {
	inbox = { bundle: null, drafts: [] };
	const store = useProjectsStore.getState();
	const { sortKey, viewMode } = store;
	store.setSortKey({ sortKey: "updatedAt" });
	store.setViewMode({ viewMode: "grid" });
	try {
		const dated = { ...project, createdAt: new Date(2026, 0, 2, 12), updatedAt: new Date(2026, 11, 9, 12) };
		await show("http://127.0.0.1:3000/", { projects: [dated] });
		expect(text()).toContain("Modified Dec 9, 2026");
		expect(text()).not.toContain("Created");
		await act(async () => { useProjectsStore.getState().setSortKey({ sortKey: "createdAt" }); });
		expect(text()).toContain("Created Jan 2, 2026");
		// In list view the date has no column header, so it says what it is on hover.
		await act(async () => { useProjectsStore.getState().setViewMode({ viewMode: "list" }); });
		expect(dom.document.querySelector("span[title='Created Jan 2, 2026']")?.textContent).toBe("Jan 2, 2026");
		await act(async () => { useProjectsStore.getState().setSortKey({ sortKey: "updatedAt" }); });
		expect(dom.document.querySelector("span[title='Modified Dec 9, 2026']")?.textContent).toBe("Dec 9, 2026");
	} finally {
		useProjectsStore.getState().setSortKey({ sortKey });
		useProjectsStore.getState().setViewMode({ viewMode });
	}
});

test("Enter on the sort direction button leaves it to the button's click, so it turns once", async () => {
	inbox = { bundle: null, drafts: [] };
	await show("http://127.0.0.1:3000/");
	const before = useProjectsStore.getState().sortOrder;
	const sort = dom.document.querySelector("button[aria-label^='Sort ']") as unknown as HTMLElement;
	await act(async () => {
		sort.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }) as unknown as Event);
	});
	expect(useProjectsStore.getState().sortOrder).toBe(before);
	await act(async () => { sort.click(); });
	expect(useProjectsStore.getState().sortOrder).not.toBe(before);
	await act(async () => { sort.click(); });
});

test("Enter on a project's menu button opens its menu", async () => {
	inbox = { bundle: null, drafts: [] };
	await show("http://127.0.0.1:3000/");
	const menu = dom.document.querySelector("button[aria-label='Project menu']") as unknown as HTMLElement;
	expect(menu.className).toContain("focus-visible:opacity-100");
	await act(async () => {
		menu.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }) as unknown as Event);
	});
	expect(menu.getAttribute("aria-expanded")).toBe("true");
});

test("coming back to the page reads the project list again: a project another tab made shows (#1164)", async () => {
	inbox = { bundle: null, drafts: [] };
	await show("http://127.0.0.1:3000/");
	expect(text()).toContain("Podcast 12");
	expect(text()).not.toContain("Made elsewhere");
	const reads = spy(projectListStorage, "loadProjectSummaries", async () => [{ ...project, id: "p2", name: "Made elsewhere" }, project]);
	reads.mockClear();
	// Back to the tab, also right after the page opened: shown, then focused, one read for both.
	await act(async () => { dom.dispatchEvent(new dom.Event("blur")); });
	await act(async () => { dom.document.dispatchEvent(new dom.Event("visibilitychange")); });
	await settle();
	expect(reads).toHaveBeenCalledTimes(1);
	expect(text()).toContain("Made elsewhere");
	await act(async () => { dom.dispatchEvent(new dom.Event("focus")); });
	await settle();
	expect(reads).toHaveBeenCalledTimes(1);
	// Away and back again, however soon: read again.
	await act(async () => { dom.dispatchEvent(new dom.Event("blur")); });
	await act(async () => { dom.dispatchEvent(new dom.Event("focus")); });
	await settle();
	expect(reads).toHaveBeenCalledTimes(2);
	// The page opened again (back from a project, say): read again, once also where React opens it twice.
	await act(async () => { root?.unmount(); });
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<StrictMode><LocaleProvider initialLocale="en"><TooltipProvider><HomePage /></TooltipProvider></LocaleProvider></StrictMode>); });
	await settle();
	expect(reads).toHaveBeenCalledTimes(3);
});

test("Open a project file sends the chosen file, then opens the editor on it; a refused one says why (#1990)", async () => {
	inbox = { bundle: null, drafts: [] };
	await show("http://127.0.0.1:3000/");
	const opener = dom.document.querySelector("[data-open-project-file]")!;
	expect(opener.getAttribute("aria-label")).toBe("Open a project file");
	const input = dom.document.querySelector("[data-project-file-input]") as unknown as HTMLInputElement;
	expect(input.getAttribute("accept")).toBe(".bopcut");
	const successes = spy(toast, "success", () => "");
	const errors = spy(toast, "error", () => "");
	const choose = async (file: File) => {
		Object.defineProperty(input, "files", { configurable: true, value: [file] });
		await act(async () => { input.dispatchEvent(new dom.Event("change", { bubbles: true }) as unknown as Event); });
		await settle();
	};
	const trip = new File(["tar"], "Trip.bopcut");
	await choose(trip);
	expect(projectFiles.at(-1)).toBe(trip);
	expect(pushed.at(-1)).toBe("/editor/p9");
	expect(successes.mock.calls.at(-1) as unknown).toEqual(["“Trip” is here now", expect.objectContaining({ description: "It was saved without its media: relink them in the Media tab." })]);
	pushed.length = 0;
	projectFileAnswer = () => Response.json({ error: "“Trip” is already here. Open it from the projects page, or delete it first to open this copy instead." }, { status: 409 });
	await choose(trip);
	expect(pushed).toEqual([]);
	expect(errors.mock.calls.at(-1) as unknown).toEqual(["The project file was not opened", expect.objectContaining({ description: "“Trip” is already here. Open it from the projects page, or delete it first to open this copy instead." })]);
});

test("Storage on Setup is measured when asked: projects biggest first, and Clear for what bopcut makes again (#1995)", async () => {
	usageReads.length = 0;
	await show("http://127.0.0.1:3000/?tab=setup");
	await settle();
	const card = dom.document.querySelector("[data-storage-card]")!;
	expect(card.textContent).toContain("Measured when you ask.");
	expect(usageReads).toEqual([]);
	await act(async () => { (card.querySelector("[data-storage-measure]") as unknown as HTMLElement).click(); });
	await settle();
	expect(usageReads).toHaveLength(1);
	expect(card.textContent).toContain("bopcut uses 4.6 GB on this computer.");
	expect([...card.querySelectorAll("[data-storage-project]")].map((row) => row.getAttribute("data-storage-project"))).toEqual(["big", "p1"]);
	const big = card.querySelector("[data-storage-project='big']")!;
	expect(big.textContent).toContain("1.5 GB");
	expect(big.textContent).toContain("earlier versions 3 MB");
	expect(big.querySelector("a")?.getAttribute("href")).toBe("/editor/big");
	// Nothing in the trash: no row for it. Scrub copies always have one.
	expect([...card.querySelectorAll("[data-storage-part]")].map((row) => row.getAttribute("data-storage-part"))).toEqual(["proxies", "frames", "exports", "app"]);
	const successes = spy(toast, "success", () => "");
	await act(async () => { (card.querySelector("[data-storage-clear='frames']") as unknown as HTMLElement).click(); });
	await settle();
	expect(posts.at(-1)).toEqual({ url: "/api/storage/usage/clear", body: { what: "frames" } });
	expect(successes.mock.calls.at(-1)?.[0] as unknown).toBe("40 MB cleared");
	expect(card.querySelector("[data-storage-part='frames']")).toBeNull();
	await act(async () => { (card.querySelector("[data-storage-clear='proxies']") as unknown as HTMLElement).click(); });
	await settle();
	expect(card.querySelector("[data-storage-part='proxies']")?.textContent).toContain("0 bytes");
	expect(usageReads).toHaveLength(3);
});

test("a page opened in a window without focus reads the list again when the window is focused (#1164)", async () => {
	inbox = { bundle: null, drafts: [] };
	spy(dom.document, "hasFocus", () => false);
	await show("http://127.0.0.1:3000/");
	const reads = spy(projectListStorage, "loadProjectSummaries", async () => [{ ...project, id: "p2", name: "Made elsewhere" }, project]);
	reads.mockClear();
	await act(async () => { dom.dispatchEvent(new dom.Event("focus")); });
	await settle();
	expect(reads).toHaveBeenCalledTimes(1);
	expect(text()).toContain("Made elsewhere");
});

test("a project whose file is damaged says so, and goes back to its latest version when asked", async () => {
	inbox = { bundle: null, drafts: [] };
	let damaged = [{ id: "p2", name: "Wedding", versionAt: "2026-12-01T10:00:00.000Z" }, { id: "p3", name: "Old trip", versionAt: null as string | null }];
	spy(projectListStorage, "damagedProjects", () => damaged);
	const repair = spy(projectListStorage, "repairProject", async () => { damaged = damaged.slice(1); return true; });
	await show("http://127.0.0.1:3000/");
	expect(text()).toContain('"Wedding" cannot be opened');
	expect(text()).toContain("Dec 1, 2026");
	expect(text()).toContain("Its media are still in projects/p3");
	expect([...dom.document.querySelectorAll("button")].filter((node) => node.textContent === en["projects.repair"])).toHaveLength(1);
	await act(async () => { button(en["projects.repair"])?.click(); });
	await settle();
	expect(repair).toHaveBeenCalledWith("p2");
	expect(text()).not.toContain("Wedding");
	expect(text()).toContain("Old trip");
});

test("a selected project archived in another tab leaves the selection when the list is read again (#1164)", async () => {
	inbox = { bundle: null, drafts: [] };
	await show("http://127.0.0.1:3000/", { projects: [project, { ...project, id: "p2", name: "Second" }] });
	await act(async () => { useProjectsStore.setState({ selectedProjectIds: ["p1", "p2"], lastSelectedProjectId: "p2" }); });
	spy(projectListStorage, "loadArchivedProjectIds", async () => ["p2"]);
	await act(async () => { dom.dispatchEvent(new dom.Event("blur")); });
	await act(async () => { dom.dispatchEvent(new dom.Event("focus")); });
	await settle();
	expect(text()).not.toContain("Second");
	// Also as where a Shift-click range starts.
	expect(useProjectsStore.getState()).toMatchObject({ selectedProjectIds: ["p1"], lastSelectedProjectId: null });
	await act(async () => { useProjectsStore.getState().clearSelectedProjects(); });
});

test("the projects and their lengths show without making an editor", async () => {
	inbox = { bundle: null, drafts: [] };
	const made = spy(EditorCore, "getInstance", () => { throw new Error("The list made an editor"); });
	await show("http://127.0.0.1:3000/", { projects: [{ ...project, duration: 65 * 120_000 }, { ...project, id: "long", name: "Stream", duration: 3_725 * 120_000 }] });
	expect(text()).toContain("Podcast 12");
	expect(text()).toContain("01:05");
	expect(text()).toContain("01:02:05");
	expect(made).not.toHaveBeenCalled();
});
