import { afterEach, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { EditorCore } from "@/core";
import { MediaDragOverlay } from "@/components/editor/panels/assets/drag-overlay";
import { PropertyParamField } from "@/components/editor/panels/properties/components/property-param-field";
import { textStyleParams } from "@/text/style";
import { getRegionLabelKey, resolveQueryToRegions } from "@/stickers/providers/flags";
import { LocaleProvider } from "./provider";
import { createTranslator } from "./translate";

// The property field reads the editor: its core must not outlive this file (a render-only core needs none).
afterEach(() => EditorCore.reset());

test.each([
	["en", "Processing your files (46%)", "Make the spoken word stand out"],
	["id", "Memproses file (46%)", "Tonjolkan kata yang sedang diucapkan"],
] as const)("renders editor panel copy in %s", (locale, progress, property) => {
	const param = textStyleParams.find(({ key }) => key === "caption.activeEnabled");
	if (!param) throw new Error("Missing caption property");

	const html = renderToStaticMarkup(
		<LocaleProvider initialLocale={locale}>
			<MediaDragOverlay isVisible isProcessing progress={46} />
			<PropertyParamField
				param={param}
				value={true}
				onPreview={() => {}}
				onCommit={() => {}}
			/>
		</LocaleProvider>,
	);

	expect(html).toContain(progress);
	expect(html).toContain(property);
});

test("translates flag headings while preserving region search aliases", () => {
	const t = createTranslator("id");
	const region = getRegionLabelKey({ query: "west europe" });
	const group = getRegionLabelKey({ query: "europe" });

	if (!region || !group) throw new Error("Missing flag heading");
	expect(t(region)).toBe("Eropa Barat");
	expect(t(group)).toBe("Eropa");
	expect(resolveQueryToRegions({ query: "west europe" })).toEqual(new Set(["Western Europe"]));
	expect(resolveQueryToRegions({ query: "constructor" })).toBeNull();
});
