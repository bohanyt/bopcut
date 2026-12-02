import { afterEach, beforeEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
	ContextMenu,
	ContextMenuContent,
	ContextMenuItem,
	ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { TrackRowMenuTrigger } from "./track-row-menu";

let dom: Window;
let root: Root;
let restoreGlobals: () => void;

beforeEach(() => {
	dom = new Window();
	const globals = {
		window: dom,
		document: dom.document,
		Node: dom.Node,
		Element: dom.Element,
		HTMLElement: dom.HTMLElement,
		getComputedStyle: dom.getComputedStyle.bind(dom),
		requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
		cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
		ResizeObserver: dom.ResizeObserver,
		IS_REACT_ACT_ENVIRONMENT: true,
	};
	const originals = Object.keys(globals).map(
		(key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
	);
	for (const [key, value] of Object.entries(globals)) {
		Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
	}
	restoreGlobals = () => {
		for (const [key, descriptor] of originals) {
			if (descriptor) Object.defineProperty(globalThis, key, descriptor);
			else Reflect.deleteProperty(globalThis, key);
		}
	};
	const host = dom.document.body.appendChild(dom.document.createElement("div"));
	root = createRoot(host as unknown as HTMLElement);
});

afterEach(async () => {
	act(() => root.unmount());
	restoreGlobals();
	await dom.close();
});

/** A track row with its menu, holding one clip with its own menu, as the timeline nests them. */
function Row() {
	return (
		<ContextMenu>
			<TrackRowMenuTrigger>
				<div id="row">
					<ContextMenu>
						<ContextMenuTrigger asChild>
							<div id="clip" data-timeline-element-id="clip">
								<span id="label">Clip</span>
							</div>
						</ContextMenuTrigger>
						<ContextMenuContent>
							<ContextMenuItem>Delete clip</ContextMenuItem>
						</ContextMenuContent>
					</ContextMenu>
				</div>
			</TrackRowMenuTrigger>
			<ContextMenuContent>
				<ContextMenuItem>Delete track</ContextMenuItem>
			</ContextMenuContent>
		</ContextMenu>
	);
}

/** Which menus are open: the clip's and the row's (their triggers carry the menu's state). */
const openMenus = () =>
	["clip", "row"].filter((id) => dom.document.getElementById(id)?.getAttribute("data-state") === "open");

/** A finger held still on the element with this id for longer than a long press. */
async function longPress(id: string) {
	const target = dom.document.getElementById(id);
	if (!target) throw new Error(`no #${id}`);
	const pointer = (type: string) =>
		new dom.PointerEvent(type, { bubbles: true, cancelable: true, pointerType: "touch", pointerId: 1 });
	act(() => {
		target.dispatchEvent(pointer("pointerdown"));
	});
	await act(() => new Promise((resolve) => setTimeout(resolve, 800)));
	act(() => {
		target.dispatchEvent(pointer("pointerup"));
	});
}

test("a finger held on a clip opens the clip's menu only", async () => {
	act(() => root.render(<Row />));
	await longPress("label");
	expect(openMenus()).toEqual(["clip"]);
});

test("a finger held on empty row space opens the row's menu", async () => {
	act(() => root.render(<Row />));
	await longPress("row");
	expect(openMenus()).toEqual(["row"]);
});

test("a right click opens the clip's menu on a clip and the row's menu on empty row space", () => {
	act(() => root.render(<Row />));
	const rightClick = (id: string) => {
		const target = dom.document.getElementById(id);
		if (!target) throw new Error(`no #${id}`);
		act(() => {
			target.dispatchEvent(new dom.PointerEvent("pointerdown", { bubbles: true, cancelable: true, pointerType: "mouse", button: 2 }));
			target.dispatchEvent(new dom.MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 }));
		});
	};
	rightClick("label");
	expect(openMenus()).toEqual(["clip"]);
	act(() => root.render(<></>));
	act(() => root.render(<Row />));
	rightClick("row");
	expect(openMenus()).toEqual(["row"]);
});
