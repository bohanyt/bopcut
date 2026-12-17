import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import { createPortal } from "react-dom";
import type { Root } from "react-dom/client";
import { LocaleProvider } from "@/i18n/provider";
import type { TemplateFile } from "../file";
import * as drawing from "../strip";
import { STRIP_FRAMES, stripPlay } from "../strip-look";
import { besideButtons, StripPicture, usePlayOnCard } from "./strip-picture";
import { previewLengths, TimingPreview } from "./timing-preview";

const TIMING = { duration: 5, in: 0.7, out: 0.4 };
type Played = { frames: { offset: number; transform: string }[]; options: { duration: number; iterations: number }; onfinish: (() => void) | null; cancelled: boolean };

let dom: Window;
let root: Root;
let restoreGlobals: () => void;
let played: Played[];

beforeEach(async () => {
	dom = new Window();
	const globals = { window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, Element: dom.Element, HTMLElement: dom.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true };
	const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
	restoreGlobals = () => {
		for (const [key, descriptor] of originals) {
			if (descriptor) Object.defineProperty(globalThis, key, descriptor);
			else Reflect.deleteProperty(globalThis, key);
		}
	};
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
	played = [];
	Object.assign(dom.HTMLElement.prototype, {
		animate(frames: Played["frames"], options: Played["options"]) {
			const animation = { frames, options, onfinish: null, cancelled: false, cancel() { this.cancelled = true; } };
			played.push(animation);
			return animation;
		},
	});
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as unknown as HTMLElement);
});
afterEach(async () => {
	await act(async () => root.unmount());
	await dom.close();
	restoreGlobals();
	mock.restore();
});

const one = (selector: string) => dom.document.querySelector(selector) as unknown as HTMLElement;
const fire = (selector: string, type: string, init: object = {}) =>
	act(async () => { one(selector).dispatchEvent(new dom.PointerEvent(type, { bubbles: true, cancelable: true, ...init }) as never); });

let doubled = 0;
function Card() {
	const { playing, stop, handlers } = usePlayOnCard();
	return (
		<div id="card" onDoubleClick={(event) => { if (besideButtons(event)) doubled++; }} {...handlers}>
			<StripPicture src="/strip.webp" frame={{ width: 1080, height: 1920 }} timing={TIMING} playing={playing} onEnd={stop} />
			<button type="button">+</button>
			{createPortal(<input id="renaming" />, dom.document.body as never)}
		</div>
	);
}

test("a card plays its pictures while the mouse is on it, then shows the one from the middle again", async () => {
	await act(async () => root.render(<Card />));
	expect([one("img").style.width, one("img").style.transform, played.length]).toEqual([`${STRIP_FRAMES * 100}%`, "translateX(-50%)", 0]);
	await fire("img", "pointerover", { pointerType: "mouse" });
	const [{ frames, options }] = played;
	expect([frames.length, frames[0].transform, frames.at(-1)!.transform, options.iterations]).toEqual([STRIP_FRAMES, "translateX(-0%)", `translateX(-${(15 * 100) / 16}%)`, Number.POSITIVE_INFINITY]);
	expect(options.duration).toBeCloseTo(stripPlay(TIMING).seconds * 1000, 5);
	await fire("img", "pointerout", { pointerType: "mouse", relatedTarget: dom.document.body });
	expect([played.length, played[0].cancelled]).toEqual([1, true]);
});

test("a tap plays it once; a tap on a button, or in a dialog the card opened, does not", async () => {
	await act(async () => root.render(<Card />));
	await fire("button", "click", { pointerType: "touch" });
	await fire("#renaming", "click", { pointerType: "touch" });
	await fire("img", "click", { pointerType: "mouse" });
	expect(played.length).toBe(0);
	await fire("img", "click", { pointerType: "touch" });
	expect([played.length, played[0].options.iterations]).toEqual([1, 1]);
	await act(async () => played[0].onfinish!());
	expect(played[0].cancelled).toBe(true);
	await fire("img", "click", { pointerType: "touch" });
	expect(played.length).toBe(2);
	// Two quick clicks to select a word in that dialog do not add the template either.
	doubled = 0;
	await fire("#renaming", "dblclick");
	await fire("button", "dblclick");
	expect(doubled).toBe(0);
	await fire("img", "dblclick");
	expect(doubled).toBe(1);
});

test("nothing moves for someone who asked for less motion", async () => {
	spyOn(dom, "matchMedia").mockReturnValue({ matches: true } as never);
	await act(async () => root.render(<Card />));
	await fire("img", "pointerover", { pointerType: "mouse" });
	expect(played.length).toBe(0);
});

test("the dialog shows the design as short as its start and end allow and twice as long, until those are changed", async () => {
	expect(previewLengths({ duration: 5, in: 0.7, out: 0.4 })).toEqual([1.3, 10]);
	expect(previewLengths({ duration: 5, in: 0, out: 0 })).toEqual([2.5, 10]);
	expect(previewLengths({ duration: 1, in: 0.9, out: 0.5 })).toEqual([1, 2]);
	const drawn = spyOn(drawing, "drawStrip").mockImplementation(async (_file, { duration } = {}) => `strip of ${duration}`);
	const preview = (end: number) => act(async () => root.render(
		<LocaleProvider initialLocale="en"><TimingPreview make={async () => ({ duration: 5, in: 0.7, out: end, frame: { width: 1920, height: 1080 } }) as TemplateFile} start={0.7} end={end} disabled={false} /></LocaleProvider>,
	));
	const texts = () => [...dom.document.querySelectorAll("figcaption, button, [role='status']")].map(({ textContent }) => textContent);
	await preview(0.4);
	expect([texts(), drawn.mock.calls.length]).toEqual([["Try it short and long"], 0]);
	await act(async () => { one("button").click(); await new Promise((resolve) => setTimeout(resolve, 20)); });
	expect(texts()).toEqual(["Short: 1.3 s", "Long: 10 s"]);
	expect(played.map(({ options }) => Math.round(options.duration))).toEqual([Math.round(stripPlay({ duration: 1.3, in: 0.7, out: 0.4 }).seconds * 1000), 2100]);
	await preview(0.2);
	expect(texts()).toEqual(["Try it short and long"]);
	drawn.mockRejectedValue(new Error("no"));
	await act(async () => { one("button").click(); await new Promise((resolve) => setTimeout(resolve, 20)); });
	expect(texts()).toEqual(["Try it short and long", "The preview could not be drawn"]);
});
