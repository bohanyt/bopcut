"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { ElementParamDefinition } from "@/params/registry";
import { getTextMeasurementContext, measureTextElement } from "@/text/measure-element";
import { OUTLINE_UNITS, outlineIn, type OutlineLayer, outlineUnit, type OutlineUnit, outlineWidthKeys } from "@/text/outline-unit";
import type { TextElement } from "@/timeline";
import { cn } from "@/utils/ui";
import { useElementPlayhead } from "../hooks/use-element-playhead";
import { ElementParamField } from "./element-params-tab";

const NAMES = { outer: "text.outerStrokeSize", inner: "text.innerStrokeSize" } as const;
const HINTS = { em: "text.strokeInEm", px: "text.strokeInPixels" } as const satisfies Record<OutlineUnit, string>;

/** The width of one ring of a text's outline: one number, in em or in pixels. Switching keeps how it looks. */
export function OutlineWidthField({ element, trackId, layer, params }: {
	element: TextElement;
	trackId: string;
	layer: OutlineLayer;
	params: Record<OutlineUnit, ElementParamDefinition>;
}) {
	const { t } = useI18n();
	const editor = useEditor();
	const { getLocalTime } = useElementPlayhead({ startTime: element.startTime, duration: element.duration, hasKeyframes: false });
	// Without a width there is no unit either: the one chosen last stays, also while the slider is at 0.
	const drawn = outlineUnit(element, layer);
	const [last, setLast] = useState<OutlineUnit>(drawn ?? "em");
	if (drawn && drawn !== last) setLast(drawn);
	const unit = drawn ?? last;
	const keys = outlineWidthKeys(layer);

	const switchTo = (next: OutlineUnit) => {
		if (next === unit) return;
		setLast(next);
		if (!drawn) return;
		const canvasHeight = editor.project.getCanvasSizeOrNull()?.height ?? 0;
		const { scaledFontSize } = measureTextElement({ element, canvasHeight, localTime: getLocalTime(), ctx: getTextMeasurementContext() });
		editor.timeline.previewElements({ updates: [{ trackId, elementId: element.id, updates: outlineIn(element, layer, next, scaledFontSize) }] });
		editor.timeline.commitPreview();
	};

	return (
		<ElementParamField
			key={unit}
			element={element}
			trackId={trackId}
			param={params[unit]}
			baseValue={Number(element.params[keys[unit]] ?? 0)}
			name={t(NAMES[layer])}
			suffix={unit}
			// The width in the other unit would come back when this one is 0.
			alsoSet={{ [keys[unit === "em" ? "px" : "em"]]: 0 }}
			afterLabel={
				<div role="group" aria-label={t("text.strokeUnit")} className="flex items-center gap-2 pointer-coarse:gap-5.5">
					{OUTLINE_UNITS.map((each) => (
						<Button
							key={each}
							type="button"
							variant="text"
							size="text"
							aria-pressed={unit === each}
							title={t(HINTS[each])}
							aria-label={t(HINTS[each])}
							className={cn("text-xs", unit === each ? "text-foreground underline underline-offset-4" : "text-muted-foreground hover:text-foreground")}
							onClick={() => switchTo(each)}
						>
							{each}
						</Button>
					))}
				</div>
			}
		/>
	);
}
