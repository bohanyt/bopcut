import { afterEach, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createTranslator } from "@/i18n/translate";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");
const { GroupMark } = await import("./timeline-element");

afterEach(() => EditorCore.reset());

test("a grouped clip's mark is a named icon that says what the group does, not its id", () => {
	for (const language of ["en", "id"] as const) {
		const label = createTranslator(language)("timeline.grouped");
		expect(label).toContain("Ctrl+Shift+G");
		expect(label).not.toContain("{");
		const html = renderToStaticMarkup(<GroupMark label={label} locked={false} />);
		expect(html).toContain('role="img"');
		expect(html).toContain(`aria-label="${label}"`);
		expect(html).toContain("<svg");
		expect(html).not.toContain(">?<");
	}
});

test("the group mark sits left of the lock mark when the clip is also locked", () => {
	expect(renderToStaticMarkup(<GroupMark label="Grouped" locked={false} />)).toContain("right-1");
	expect(renderToStaticMarkup(<GroupMark label="Grouped" locked />)).toContain("right-5");
});
