import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { DropdownMenu as Menu } from "radix-ui";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ZERO_MEDIA_TIME } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { TooltipProvider } = await import("@/components/ui/tooltip");
const { ToolbarRightSection } = await import("@/timeline/components/timeline-toolbar");
const { ProjectsToolbar } = await import("@/home/projects-tab");
const { SortMenuItem } = await import("./panels/assets/views/assets");
const { BackgroundContent } = await import("./panels/assets/views/settings/background");
const { ProjectSettings } = await import("./panels/assets/views/settings");

afterEach(() => EditorCore.reset());

/** Each button with an aria-label matching `label`, with its aria-pressed. */
function pressed(markup: string, label: RegExp) {
	const found: Array<[string, string | null]> = [];
	new HTMLRewriter().on("button[aria-label]", {
		element(button) {
			const name = button.getAttribute("aria-label") ?? "";
			if (label.test(name)) found.push([name, button.getAttribute("aria-pressed")]);
		},
	}).transform(markup);
	return found;
}

const en = (node: ReactNode) => renderToStaticMarkup(<LocaleProvider initialLocale="en"><TooltipProvider>{node}</TooltipProvider></LocaleProvider>);

function withProject(background: { type: "color"; color: string }, run: () => void) {
	const date = new Date(0);
	const getActive = spyOn(EditorCore.getInstance().project, "getActive").mockReturnValue({
		metadata: { id: "project", name: "Project", duration: ZERO_MEDIA_TIME, createdAt: date, updatedAt: date },
		scenes: [],
		currentSceneId: "scene",
		version: 1,
		settings: {
			fps: { numerator: 30, denominator: 1 },
			canvasSize: { width: 1920, height: 1080 },
			canvasSizeMode: "custom",
			lastCustomCanvasSize: { width: 1920, height: 1080 },
			background,
		},
	} as never);
	try { run(); } finally { getActive.mockRestore(); }
}

test("snapping and ripple editing say whether they are on", () => {
	const markup = en(<ToolbarRightSection zoomLevel={1} minZoom={0.1} onZoomChange={() => {}} onZoom={() => {}} />);
	expect(pressed(markup, /^(Auto snapping|Ripple editing)$/)).toEqual([["Auto snapping", "true"], ["Ripple editing", "false"]]);
});

test("every grid/list view toggle on the projects page says which view is shown", () => {
	const markup = en(<ProjectsToolbar projectIds={[]} />);
	const toggles = pressed(markup, /^(Grid view|List view)$/);
	expect(toggles.length).toBeGreaterThan(0);
	expect(toggles.every(([, state]) => state === "true" || state === "false")).toBe(true);
});

test("the chosen media sort key is a checked radio item that says its order", () => {
	const markup = en(
		<Menu.Root open>
			<Menu.Content>
				<SortMenuItem label="Name" sortKey="name" currentSortBy="name" currentSortOrder="desc" onSort={() => {}} />
				<SortMenuItem label="Type" sortKey="type" currentSortBy="name" currentSortOrder="desc" onSort={() => {}} />
			</Menu.Content>
		</Menu.Root>,
	);
	const items: Array<[string | null, string | null, string | null]> = [];
	new HTMLRewriter().on("[role]", {
		element(item) {
			if (item.getAttribute("role") === "menuitemradio") {
				items.push([item.getAttribute("aria-label"), item.getAttribute("aria-checked"), item.getAttribute("role")]);
			}
		},
	}).transform(markup);
	expect(items).toEqual([
		["Sort by Name (descending)", "true", "menuitemradio"],
		["Type", "false", "menuitemradio"],
	]);
});

test("the background color in use is the pressed swatch", () => {
	withProject({ type: "color", color: "#FFFFFF" }, () => {
		const swatches = pressed(en(<BackgroundContent />), /^Select background /);
		expect(swatches.length).toBeGreaterThan(1);
		expect(swatches.filter(([, state]) => state === "true").map(([name]) => name.toLowerCase())).toEqual(["select background #ffffff"]);
		expect(swatches.every(([, state]) => state === "true" || state === "false")).toBe(true);
	});
});

test("the canvas size choice in use is the pressed one", () => {
	withProject({ type: "color", color: "#000000" }, () => {
		const markup = en(<ProjectSettings />);
		const states: Array<string | null> = [];
		new HTMLRewriter().on("button[data-canvas-choice]", { element(button) { states.push(button.getAttribute("aria-pressed")); } }).transform(markup);
		expect(states.length).toBeGreaterThan(2);
		expect(states.filter((state) => state === "true")).toHaveLength(1);
	});
});
