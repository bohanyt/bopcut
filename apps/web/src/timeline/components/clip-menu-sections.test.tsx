import { expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { MenuSections } = await import("./timeline-element");

const separators = (html: string) => html.split('role="separator"').length - 1;

test("a clip menu in parts has one line between the parts that show something, none around empty ones", () => {
	const html = renderToStaticMarkup(
		<MenuSections
			sections={[
				[false, null],
				[<p key="a">a</p>, false],
				[undefined],
				[<p key="b">b</p>, <p key="c">c</p>],
				[<p key="d">d</p>],
				[false],
			]}
		/>,
	);
	expect(html.replace(/<div[^>]*role="separator"[^>]*><\/div>/g, "|")).toBe("<p>a</p>|<p>b</p><p>c</p>|<p>d</p>");
	expect(separators(html)).toBe(2);
	expect(renderToStaticMarkup(<MenuSections sections={[[false], []]} />)).toBe("");
});

test("the clip menu keeps scissors for Split only and offers Group and Ungroup by the clip", () => {
	const source = readFileSync(new URL("./timeline-element.tsx", import.meta.url), "utf8");
	const menu = source.slice(source.indexOf("function TimelineElementMenu("), source.indexOf("export function MenuSections("));
	expect(menu.match(/icon=\{ScissorIcon\}/g)).toHaveLength(1);
	expect(menu).toContain("isElementSourceAudioSeparated ? Undo02Icon : AudioWave01Icon");
	expect(menu).toContain('t("timeline.group")');
	expect(menu).toContain('t("timeline.ungroup")');
	// Edit first, Delete last, each in its own part.
	expect(menu.indexOf('key="split"')).toBeLessThan(menu.indexOf('key="group"'));
	expect(menu.indexOf('key="group"')).toBeLessThan(menu.indexOf('key="mute"'));
	expect(menu.indexOf('key="mute"')).toBeLessThan(menu.indexOf('key="transition"'));
	expect(menu.indexOf('key="transition"')).toBeLessThan(menu.indexOf('key="lock"'));
	expect(menu.indexOf('key="lock"')).toBeLessThan(menu.indexOf('key="delete"'));
});
