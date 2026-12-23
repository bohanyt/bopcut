import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act, type ComponentProps, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import { tabStreamMessage } from "@/agent/tab-stream";
import { DialogContent } from "@/components/ui/dialog";
import { SpeechKeyRequest } from "./speech-key-dialog";

let root: Root, page: Window;
const undo: (() => void)[] = [];
let check: { ok: boolean; error?: string };
let sent: { url: string; body: unknown }[];

beforeEach(async () => {
	page = new Window();
	check = { ok: true };
	sent = [];
	const answer = async (url: string, init: { body: string }) => {
		sent.push({ url, body: JSON.parse(init.body) });
		return Response.json(url.endsWith("test-speech") ? check : {});
	};
	for (const [name, value] of Object.entries({ window: page, document: page.document, Node: page.Node, Element: page.Element, HTMLElement: page.HTMLElement, HTMLInputElement: page.HTMLInputElement, fetch: answer, IS_REACT_ACT_ENVIRONMENT: true })) {
		const was = Object.getOwnPropertyDescriptor(globalThis, name);
		Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
		undo.push(() => { if (was) Object.defineProperty(globalThis, name, was); else Reflect.deleteProperty(globalThis, name); });
	}
	// The dialog's portal does not mount here: its content is shown in place.
	const inline = spyOn(DialogContent as unknown as { render: (props: ComponentProps<typeof DialogContent>) => ReactNode }, "render").mockImplementation(({ children }) => <div>{children}</div>);
	undo.push(() => inline.mockRestore());
	const at = page.document.createElement("div");
	page.document.body.append(at);
	const { createRoot } = await import("react-dom/client");
	root = createRoot(at as unknown as Element);
	await act(async () => root.render(<SpeechKeyRequest projectId="p1" />));
});
afterEach(async () => {
	await act(async () => root.unmount());
	for (const back of undo.splice(0).reverse()) back();
	await page.happyDOM.close();
});

const text = () => page.document.body.textContent;
const tell = (project: string, event: string, data: unknown) => act(async () => tabStreamMessage(project, event, data));
async function paste(key: string) {
	const input = page.document.querySelector("input")!;
	await act(async () => {
		Object.getOwnPropertyDescriptor(page.HTMLInputElement.prototype, "value")!.set!.call(input, key);
		input.dispatchEvent(new page.Event("input", { bubbles: true }));
	});
	await act(async () => { page.document.querySelector("form")!.dispatchEvent(new page.Event("submit", { bubbles: true, cancelable: true })); });
	await act(async () => { await Bun.sleep(5); });
}

test("asks when an AI needs the key for this project, tests what is pasted, and says what to do next", async () => {
	await tell("p2", "speech-key", { refused: false });
	await tell("p1", "words", { mediaId: "talk" });
	expect(text()).toBe("");
	await tell("p1", "speech-key", { refused: false });
	expect(text()).toContain("bopcut needs a key to hear the voice");
	expect([...page.document.querySelectorAll("a")].map((link) => link.getAttribute("href"))).toEqual(["https://aistudio.google.com/apikey", "https://console.groq.com/keys"]);
	expect(page.document.querySelector("input")!.type).toBe("password");

	check = { ok: false, error: "The service refused the key." };
	await paste("fake-wrong-key-1234");
	expect(text()).toContain("The key did not work");
	check = { ok: true };
	await paste("  fake-right-key-1234 ");
	expect(sent.filter(({ url }) => url === "/api/agent/accounts").map(({ body }) => body)).toEqual([{ speechKey: "fake-wrong-key-1234" }, { speechKey: "fake-right-key-1234" }]);
	expect(text()).toContain("Go back to your AI");
	expect(text()).not.toContain("fake-right");

	// Done with that one: a key the service refuses later is asked for again.
	await act(async () => { page.document.querySelector("button")!.dispatchEvent(new page.MouseEvent("click", { bubbles: true })); });
	expect(text()).toBe("");
	await tell("p1", "speech-key", { refused: true });
	expect(text()).toContain("refused the saved key");
});
