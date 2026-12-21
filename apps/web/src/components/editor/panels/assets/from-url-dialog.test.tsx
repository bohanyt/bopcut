import { afterAll, afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act, type ReactNode } from "react";

// The Radix dialog does not render in happy-dom: a plain stand-in shows its content while open, with a
// button standing in for Escape and the close button, and keeps what the content does with a click beside it.
let interactOutside: ((event: { preventDefault: () => void }) => void) | undefined;
const realDialog = { ...(await import("@/components/ui/dialog")) };
const plain = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
mock.module("@/components/ui/dialog", () => ({
	...realDialog,
	Dialog: ({ open, onOpenChange, children }: { open: boolean; onOpenChange: (open: boolean) => void; children?: ReactNode }) => (open ? (
		<div>
			<button type="button" onClick={() => onOpenChange(false)}>Escape</button>
			{children}
		</div>
	) : null),
	DialogContent: ({ children, onInteractOutside }: { children?: ReactNode; onInteractOutside?: (event: { preventDefault: () => void }) => void }) => {
		interactOutside = onInteractOutside;
		return <div>{children}</div>;
	},
	DialogBody: plain, DialogHeader: plain, DialogFooter: plain, DialogTitle: plain, DialogDescription: plain,
}));
mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { FromUrlDialog } = await import("./from-url-dialog");

const dom = new Window({ url: "http://127.0.0.1:3000/" });
const globals = { window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, HTMLElement: dom.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true };
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
beforeAll(() => {
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
});
afterAll(async () => {
	mock.module("@/components/ui/dialog", () => realDialog);
	EditorCore.reset();
	await dom.close();
	for (const [key, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else delete (globalThis as Record<string, unknown>)[key];
	}
});

const button = (label: string) => [...dom.document.querySelectorAll("button")].find((node) => node.textContent?.trim() === label) as unknown as HTMLButtonElement | undefined;
function type(id: string, value: string) {
	const input = dom.document.getElementById(id) as unknown as HTMLInputElement;
	Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, "value")!.set!.call(input, value);
	input.dispatchEvent(new dom.Event("input", { bubbles: true }) as never);
}

// Each test's spies and mounted dialogs, undone also when the test fails half-way.
const cleanups: (() => unknown)[] = [];
afterEach(async () => {
	for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const aborted = () => new DOMException("The operation was aborted.", "AbortError");
/** The retrieval stalls until its request is aborted; with `file`, it answers and the file is that. */
function fakeFetch(file?: () => Promise<Response>) {
	const signals: AbortSignal[] = [];
	const spy = spyOn(globalThis, "fetch").mockImplementation(((url: string, init?: RequestInit) => {
		const signal = init?.signal as AbortSignal;
		signals.push(signal);
		if (file && url.startsWith("/api/agent/retrieve")) return Promise.resolve(Response.json({ path: "retrieved/clip.mp4", name: "clip" }));
		if (file) return file();
		return new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(aborted())));
	}) as never);
	cleanups.push(() => spy.mockRestore());
	return signals;
}

async function openDialog() {
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const session = spyOn(editor.media, "startImport").mockReturnValue({ projectId: "p", signal: new AbortController().signal });
	cleanups.push(() => session.mockRestore());
	const closed: boolean[] = [];
	const onFiles = mock((_files: File[]) => new Promise<void>(() => {}));
	const { createRoot } = await import("react-dom/client");
	const root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	let mounted = true;
	const unmount = async () => {
		if (!mounted) return;
		mounted = false;
		await act(async () => { root.unmount(); });
	};
	cleanups.push(unmount);
	await act(async () => {
		root.render(<LocaleProvider initialLocale="en"><FromUrlDialog open onOpenChange={(open) => closed.push(open)} onFiles={onFiles} /></LocaleProvider>);
	});
	await act(async () => {
		type("from-url-link", "https://example.com/video");
		type("from-url-start", "0");
		type("from-url-end", "10");
	});
	const add = async () => act(async () => { button("Add")!.click(); });
	await add();
	return { closed, onFiles, add, unmount };
}

test("Cancel stops a fetch that is running, closes the dialog and leaves the form ready again", async () => {
	const signals = fakeFetch();
	const { closed, onFiles, add } = await openDialog();
	expect(signals).toHaveLength(1);
	expect(button("Fetching…")).toBeDefined();
	expect(button("Cancel")!.disabled).toBe(false);
	// The fields and Add are off while it runs: focus waits on Cancel.
	expect(dom.document.activeElement?.textContent).toBe("Cancel");
	// A click beside the dialog does not throw the fetch away.
	const preventDefault = mock(() => {});
	interactOutside?.({ preventDefault });
	expect(preventDefault).toHaveBeenCalled();

	await act(async () => { button("Cancel")!.click(); });
	expect(signals[0].aborted).toBe(true);
	expect(closed).toEqual([false]);
	expect(button("Add")!.disabled).toBe(false);
	expect(dom.document.querySelector('[role="alert"]')).toBeNull();
	expect(onFiles).not.toHaveBeenCalled();
	// Not fetching: a click beside the dialog may close it.
	const idle = mock(() => {});
	interactOutside?.({ preventDefault: idle });
	expect(idle).not.toHaveBeenCalled();

	// Straight away again: a new fetch runs, and the cancelled one does not end it or show an error.
	await add();
	expect(signals).toHaveLength(2);
	expect(signals[1].aborted).toBe(false);
	expect(button("Fetching…")).toBeDefined();
	expect(dom.document.querySelector('[role="alert"]')).toBeNull();
});

test("Escape or the close button stop the fetch too, and so does leaving the editor", async () => {
	const signals = fakeFetch();
	const first = await openDialog();
	await act(async () => { button("Escape")!.click(); });
	expect(signals[0].aborted).toBe(true);
	expect(first.closed).toEqual([false]);
	await first.unmount();

	const second = await openDialog();
	expect(signals[1].aborted).toBe(false);
	await second.unmount();
	expect(signals[1].aborted).toBe(true);
});

test("the fetched file goes to the Assets panel's import as the dialog closes; one cancelled before it arrived is not added", async () => {
	let arrive: (response: Response) => void = () => {};
	fakeFetch(() => new Promise<Response>((resolve) => { arrive = resolve; }));
	const late = await openDialog();
	await act(async () => { button("Cancel")!.click(); });
	await act(async () => { arrive(new Response(new Blob(["x"], { type: "video/mp4" }))); });
	expect(late.onFiles).not.toHaveBeenCalled();
	await late.unmount();

	const done = await openDialog();
	await act(async () => { arrive(new Response(new Blob(["x"], { type: "video/mp4" }))); });
	// Closed as the import starts (it runs on with its own progress), not when it ends.
	expect(done.closed).toEqual([false]);
	expect(done.onFiles).toHaveBeenCalledTimes(1);
	expect(done.onFiles.mock.calls[0][0][0].name).toBe("clip.mp4");
	expect(button("Add")!.disabled).toBe(true); // the form is cleared
});

/** An event stream the test sends events on, standing in for the browser's. */
class FakeEvents {
	static made: FakeEvents[] = [];
	readonly listeners = new Map<string, ((event: { data: string }) => void)[]>();
	closed = false;
	constructor(readonly url: string) { FakeEvents.made.push(this); }
	addEventListener(type: string, listener: (event: { data: string }) => void) {
		this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
	}
	close() { this.closed = true; }
	send(type: string, data: unknown) {
		for (const listener of this.listeners.get(type) ?? []) listener({ data: typeof data === "string" ? data : JSON.stringify(data) });
	}
}

test("while a section is fetched, the dialog says how far it got and the time left, or the bytes when there is no time yet", async () => {
	FakeEvents.made = [];
	const original = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
	Object.defineProperty(globalThis, "EventSource", { configurable: true, writable: true, value: FakeEvents });
	cleanups.push(() => {
		if (original) Object.defineProperty(globalThis, "EventSource", original);
		else delete (globalThis as Record<string, unknown>).EventSource;
	});
	const headers: Record<string, string>[] = [];
	const spy = spyOn(globalThis, "fetch").mockImplementation(((_url: string, init?: RequestInit) => {
		headers.push(init?.headers as Record<string, string>);
		return new Promise((_resolve, reject) => (init?.signal as AbortSignal).addEventListener("abort", () => reject(aborted())));
	}) as never);
	cleanups.push(() => spy.mockRestore());
	await openDialog();
	const status = () => dom.document.querySelector('[role="status"]')?.textContent;
	expect(status()).toBe("Fetching the section…");
	const [events] = FakeEvents.made;
	// The stream is named as the request is.
	const id = new URL(events.url, "http://127.0.0.1").searchParams.get("progress");
	expect(id).toBeTruthy();
	expect(headers[0]["X-Bopencut-Fetch-Id"]).toBe(id!);
	await act(async () => { events.send("progress", { stage: "fetching", fraction: null, secondsLeft: null, bytes: 1_572_864 }); });
	expect(status()).toBe("Fetching: 1.5 MB so far");
	await act(async () => { events.send("progress", { stage: "fetching", fraction: 0.425, secondsLeft: 170, bytes: 3_000_000 }); });
	expect(status()).toBe("Fetching: 42% · About 3 min left");
	await act(async () => { events.send("progress", "{not json"); });
	await act(async () => { events.send("progress", { stage: "converting", fraction: 0.9, secondsLeft: 1 }); });
	expect(status()).toBe("Fetching: 42% · About 3 min left");
	await act(async () => { button("Cancel")!.click(); });
	expect(events.closed).toBe(true);
});

/** The server, standing in: a section's file is named after its start; `fail` answers that start with an error. */
function fakeServer({ fail }: { fail?: number } = {}) {
	const calls: string[] = [];
	const spy = spyOn(globalThis, "fetch").mockImplementation((async (url: string, init?: RequestInit) => {
		if (url === "/api/agent/retrieve") {
			const body = JSON.parse(String(init?.body));
			calls.push(`${body.kind} ${body.start ?? body.url}`);
			if (body.kind === "info") return Response.json({ title: "A long stream", channel: "Ann", duration: 7384, thumbnail: "https://i.example/t.jpg" });
			if (body.start === fail) return Response.json({ error: "yt-dlp failed: no such section" }, { status: 502 });
			return Response.json({ path: `retrieved/part-${body.start}.mp4`, name: `part ${body.start}` });
		}
		calls.push(`file ${url}`);
		return new Response(new Blob(["x"], { type: "video/mp4" }));
	}) as never);
	cleanups.push(() => spy.mockRestore());
	return calls;
}

/** The dialog, open and empty; the import gives back an asset per file. */
async function mountDialog() {
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const session = spyOn(editor.media, "startImport").mockReturnValue({ projectId: "p", signal: new AbortController().signal });
	cleanups.push(() => session.mockRestore());
	const closed: boolean[] = [];
	const onFiles = mock(async (files: File[]) => files.map((file, index) => ({ id: `m${index}`, name: file.name, type: "video", duration: 10 }) as never));
	const { createRoot } = await import("react-dom/client");
	const root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	cleanups.push(async () => { await act(async () => { root.unmount(); }); });
	await act(async () => {
		root.render(<LocaleProvider initialLocale="en"><FromUrlDialog open onOpenChange={(open) => closed.push(open)} onFiles={onFiles} /></LocaleProvider>);
	});
	return { editor, closed, onFiles };
}

test("a live stream that is still running: its last minutes come with one press, and its link stays (#205)", async () => {
	const asked: unknown[] = [];
	const spy = spyOn(globalThis, "fetch").mockImplementation((async (url: string, init?: RequestInit) => {
		if (url !== "/api/agent/retrieve") return new Response(new Blob(["x"], { type: "video/mp4" }));
		const body = JSON.parse(String(init?.body));
		if (body.kind === "info") return Response.json({ title: "Match", channel: "Ann", live: true, window: { start: 500.2, end: 700.9 } });
		asked.push(body);
		return Response.json({ path: "retrieved/live.mp4", name: "Match 10:40-11:40" });
	}) as never);
	cleanups.push(() => spy.mockRestore());
	const { closed, onFiles } = await mountDialog();
	await act(async () => { type("from-url-link", "https://example.com/live"); });
	await act(async () => { await new Promise((resolve) => setTimeout(resolve, 700)); });
	expect(dom.document.querySelector("[data-link-info]")?.textContent).toBe("MatchLive now · Ann");
	// It goes back 3 minutes 20: five minutes are not offered.
	const live = dom.document.querySelector("[data-live]");
	expect([...live!.querySelectorAll("button")].map((each) => each.textContent)).toEqual(["30 s", "1 min", "2 min"]);
	expect(live!.textContent).toContain("8:21 to 11:40 can be fetched now");
	await act(async () => { button("1 min")!.click(); await new Promise((resolve) => setTimeout(resolve, 20)); });
	expect(asked).toEqual([{ kind: "section", url: "https://example.com/live", last: 60 }]);
	expect(onFiles.mock.calls[0][0].map(({ name }) => name)).toEqual(["Match 10:40-11:40.mp4"]);
	expect(closed).toEqual([false]);
	expect((dom.document.getElementById("from-url-link") as unknown as HTMLInputElement).value).toBe("https://example.com/live");
});

const ranges = () => dom.document.querySelectorAll("[data-range]").length;
const alertText = () => dom.document.querySelector('[role="alert"] p')?.textContent;

test("several ranges are fetched one after another and imported in order; Put on the timeline places what the import gave back", async () => {
	const calls = fakeServer();
	const { editor, closed, onFiles } = await mountDialog();
	const execute = spyOn(editor.command, "execute").mockImplementation(() => undefined);
	const open = spyOn(editor.scenes, "getActiveSceneOrNull").mockReturnValue({ id: "main", tracks: { overlay: [], main: { id: "t-main", elements: [] }, audio: [] } } as never);
	cleanups.push(() => { execute.mockRestore(); open.mockRestore(); });
	await act(async () => {
		type("from-url-link", "https://example.com/video");
		type("from-url-start", "0");
		type("from-url-end", "10");
	});
	await act(async () => { (dom.document.querySelector("[data-add-range]") as unknown as HTMLButtonElement).click(); });
	expect(ranges()).toBe(2);
	// The new range takes focus, and its fields say which range they are.
	expect(dom.document.activeElement?.id).toBe("from-url-start-2");
	expect(dom.document.getElementById("from-url-end-2")?.getAttribute("aria-label")).toBe("Range 2 end");
	await act(async () => {
		type("from-url-start-2", "1:00");
		type("from-url-end-2", "1:20");
	});
	// The checkbox tells its hidden input with the page's own Event.
	const realEvent = Object.getOwnPropertyDescriptor(globalThis, "Event");
	Object.defineProperty(globalThis, "Event", { configurable: true, writable: true, value: dom.Event });
	cleanups.push(() => { if (realEvent) Object.defineProperty(globalThis, "Event", realEvent); });
	await act(async () => { (dom.document.getElementById("from-url-timeline") as unknown as HTMLButtonElement).click(); });
	expect(dom.document.getElementById("from-url-timeline")?.getAttribute("aria-checked")).toBe("true");
	await act(async () => { button("Add")!.click(); });
	expect(calls).toEqual(["section 0", "file /api/agent/file?p=retrieved%2Fpart-0.mp4", "section 60", "file /api/agent/file?p=retrieved%2Fpart-60.mp4"]);
	expect(closed).toEqual([false]);
	expect(onFiles).toHaveBeenCalledTimes(1);
	expect(onFiles.mock.calls[0][0].map((file: File) => file.name)).toEqual(["part 0.mp4", "part 60.mp4"]);
	// Both, in one Undo step.
	expect(execute).toHaveBeenCalledTimes(1);
	// The form is ready for another link, with one range.
	expect(ranges()).toBe(1);
});

test("a range that fails: those before it are added, the rest stay with the reason; a wrong time names its range", async () => {
	const calls = fakeServer({ fail: 20 });
	const { closed, onFiles } = await mountDialog();
	await act(async () => {
		type("from-url-link", "https://example.com/video");
		type("from-url-start", "0");
		type("from-url-end", "10");
	});
	for (let i = 0; i < 2; i++) await act(async () => { (dom.document.querySelector("[data-add-range]") as unknown as HTMLButtonElement).click(); });
	await act(async () => {
		type("from-url-start-2", "20");
		type("from-url-end-2", "5");
		type("from-url-start-3", "40");
		type("from-url-end-3", "50");
	});
	await act(async () => { button("Add")!.click(); });
	expect(alertText()).toStartWith("Range 2: ");
	expect(calls).toEqual([]);
	await act(async () => { type("from-url-end-2", "30"); });
	await act(async () => { button("Add")!.click(); });
	expect(calls.filter((call) => call.startsWith("section"))).toEqual(["section 0", "section 20"]);
	expect(onFiles.mock.calls[0][0].map((file: File) => file.name)).toEqual(["part 0.mp4"]);
	expect(closed).toEqual([]);
	expect(ranges()).toBe(2);
	expect((dom.document.getElementById("from-url-start") as unknown as HTMLInputElement).value).toBe("20");
	expect(alertText()).toBe("Range 1: yt-dlp failed: no such section");
	// Removing a range gives focus to Add another range.
	await act(async () => { (dom.document.querySelector('[aria-label="Remove range 1"]') as unknown as HTMLButtonElement).click(); });
	expect(ranges()).toBe(1);
	expect(dom.document.activeElement?.hasAttribute("data-add-range")).toBe(true);
});

test("once typing rests, the link is read for its title and thumbnail", async () => {
	const calls = fakeServer();
	await mountDialog();
	await act(async () => { type("from-url-link", "https://example.com/video"); });
	expect(dom.document.querySelector("[data-link-info]")).toBeNull();
	await act(async () => { await new Promise((resolve) => setTimeout(resolve, 700)); });
	expect(calls).toEqual(["info https://example.com/video"]);
	const card = dom.document.querySelector("[data-link-info]")!;
	expect(card.textContent).toBe("A long streamAnn · 2:03:04");
	expect(card.querySelector("img")?.getAttribute("src")).toBe("https://i.example/t.jpg");
	expect(card.querySelector("img")?.getAttribute("referrerpolicy")).toBe("no-referrer");
	// Another link: the card goes until that one is read.
	await act(async () => { type("from-url-link", "https://example.com/other"); });
	expect(dom.document.querySelector("[data-link-info]")).toBeNull();
});
