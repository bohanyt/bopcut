"use client";

// The 3D switch of a text clip, at the top of its Text tab, and while it is on the ready-made looks.
import type { CSSProperties } from "react";
import { SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Section, SectionContent } from "@/components/section";
import { Switch } from "@/components/ui/switch";
import { usePropertiesStore } from "@/components/editor/panels/properties/stores/properties-store";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { StaticMessageKey } from "@/i18n/translate";
import { drawnThickness } from "@/text/preset-card-style";
import type { TextElement } from "@/timeline";
import { cn } from "@/utils/ui";
import { currentLook, isLookColor, lookStyle, type Text3dLookId, TEXT_3D_LOOKS, turnedOn, withLook } from "../looks";
import { is3dText, TEXT_3D } from "../params";

export const TEXT_3D_TAB = "text3d";

const LABELS: Record<Text3dLookId, StaticMessageKey> = {
	clean: "text3d.clean", gold: "text3d.gold", chrome: "text3d.chrome", toon: "text3d.toon",
};
/** What metal mirrors, drawn over the front of the sample. */
const SHEEN: Partial<Record<Text3dLookId, string>> = {
	gold: "linear-gradient(170deg, #fff3c4 10%, #ffc53d 40%, #a8620f 58%, #ffd970 80%)",
	chrome: "linear-gradient(170deg, #ffffff 10%, #cfd6e2 40%, #5f6a7d 58%, #f2f5fa 80%)",
};

/** Each text's own color from before a look painted it, so Clean and Toon bring it back while looks are tried. */
const ownColors = new Map<string, unknown>();

export function Text3dSection({ element, trackId }: { element: TextElement; trackId: string }) {
	const { t } = useI18n();
	const editor = useEditor();
	const openTab = usePropertiesStore((state) => state.openTab);
	const on = is3dText(element);
	const chosen = on ? currentLook(element.params) : null;
	const change = (patch: Partial<TextElement>) => editor.timeline.updateElements({ updates: [{ trackId, elementId: element.id, patch }] });
	const before = ownColors.get(element.id);
	const look = (id: Text3dLookId) => {
		if (!isLookColor(element.params.color)) ownColors.set(element.id, element.params.color);
		const { params, animations } = withLook(element, id, before);
		change({ params, ...(animations && { animations }) });
	};

	return (
		<Section sectionKey={`${element.id}:text-3d`} className="border-t">
			<label className="flex min-h-11 cursor-pointer items-center justify-between gap-2 px-4 text-sm font-medium" data-text-3d-switch>
				{t("params.text3d")}
				<Switch
					aria-label={t("params.text3d")}
					checked={on}
					// Off keeps what was set, for the next time.
					onCheckedChange={(checked) => change({ params: checked ? turnedOn(element).params : { ...element.params, [TEXT_3D]: false } })}
				/>
			</label>
			{on && (
				<SectionContent className="flex flex-col gap-3">
					<div className="grid grid-cols-4 gap-1.5" role="group" aria-label={t("text3d.looks")}>
						{TEXT_3D_LOOKS.map(({ id }) => (
							<button
								key={id}
								type="button"
								data-text-3d-look={id}
								aria-pressed={chosen === id}
								onClick={() => look(id)}
								className={cn(
									"focus-visible:ring-ring flex min-w-0 cursor-pointer flex-col items-center gap-1 rounded-md border p-1 pb-1.5 text-xs outline-none focus-visible:ring-2",
									chosen === id ? "border-primary bg-accent" : "hover:bg-accent/60",
								)}
							>
								<LookSample id={id} color={element.params.color} before={before} />
								<span className="max-w-full truncate">{t(LABELS[id])}</span>
							</button>
						))}
					</div>
					<Button variant="outline" size="sm" className="w-full pointer-coarse:h-10" data-text-3d-settings onClick={() => openTab({ elementType: element.type, tabId: TEXT_3D_TAB })}>
						<SlidersHorizontal aria-hidden />
						{t("text3d.settings")}
					</Button>
				</SectionContent>
			)}
		</Section>
	);
}

/** Two letters as the look has them, drawn with CSS. */
function LookSample({ id, color, before }: { id: Text3dLookId; color: unknown; before: unknown }) {
	const style = lookStyle(id, color, before);
	const sheen = SHEEN[id];
	const front: CSSProperties = sheen
		? { backgroundImage: sheen, backgroundClip: "text", WebkitBackgroundClip: "text", color: "transparent" }
		: { color: String(style.color) };
	const outline: CSSProperties = id === "toon" ? { WebkitTextStroke: `3px ${style.toonOutlineColor}`, paintOrder: "stroke" } : {};
	return (
		<span aria-hidden className="flex h-11 w-full items-center justify-center overflow-hidden rounded-sm bg-neutral-700">
			<span className="relative text-2xl leading-none font-extrabold" style={{ transform: "perspective(90px) rotateY(22deg)" }}>
				<span style={{ color: String(style["text3d.sideColor"]), ...outline, ...drawnThickness(String(style["text3d.sideColor"])) }}>Aa</span>
				<span className="absolute inset-0" style={{ ...front, ...outline }}>Aa</span>
			</span>
		</span>
	);
}
