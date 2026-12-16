import { expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createTranslator } from "@/i18n/translate";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { AttachedMark, GroupMark, cornerSlots } = await import("./timeline-element");

test("a grouped clip's mark is a named icon that says what the group does, not its id", () => {
	for (const language of ["en", "id"] as const) {
		const translate = createTranslator(language);
		// The ungroup key is the one set now (none named when it has none).
		expect(translate("timeline.grouped")).not.toContain("Ctrl");
		const label = translate("timeline.groupedWithKey", { key: "Ctrl+U" });
		expect(label).toContain("(Ctrl+U ");
		expect(label).not.toContain("{");
		const html = renderToStaticMarkup(<GroupMark label={label} locked={false} />);
		expect(html).toContain('role="img"');
		expect(html).toContain(`aria-label="${label}"`);
		expect(html).toContain("<svg");
	}
});

test.each([
	{ locked: false, grouped: false },
	{ locked: true, grouped: false },
	{ locked: false, grouped: true },
	{ locked: true, grouped: true },
])("the lock mark, group mark and keyframe toggle never share a corner place (locked $locked, grouped $grouped)", ({ locked, grouped }) => {
	const slots = cornerSlots({ locked, grouped });
	// The lock mark always sits at right-1.
	const taken = [...(locked ? ["right-1"] : []), ...(grouped ? [slots.group] : []), slots.keyframeToggle];
	expect(new Set(taken).size).toBe(taken.length);
	if (grouped) expect(renderToStaticMarkup(<GroupMark label="Grouped" locked={locked} />)).toContain(slots.group);
	// The mark of an attached clip is between them and the toggle.
	const linked = cornerSlots({ locked, grouped, attached: true });
	const all = [...(locked ? ["right-1"] : []), ...(grouped ? [linked.group] : []), linked.attached, linked.keyframeToggle];
	expect(new Set(all).size).toBe(all.length);
	const html = renderToStaticMarkup(<AttachedMark label="Attached to Mover" locked={locked} grouped={grouped} />);
	expect(html).toContain(`${linked.attached}"`);
	expect(html).toContain('aria-label="Attached to Mover"');
});
