"use client";

import { Section, SectionContent } from "@/components/section";
import { Button } from "@/components/ui/button";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { StaticMessageKey } from "@/i18n/translate";
import { getElementParam } from "@/params/registry";
import { PITCH_PRESETS, pitchShift, type PitchPreset } from "@/retime/pitch";
import type { TimelineElement } from "@/timeline";
import { ElementParamField } from "./element-params-tab";

const LABELS: Record<PitchPreset, StaticMessageKey> = {
	chipmunk: "pitch.chipmunk",
	higher: "pitch.higher",
	deeper: "pitch.deeper",
	monster: "pitch.monster",
};

/** A clip's pitch, from its Audio properties tab: in semitones, with ready-made voices. A voice chosen again goes back to its own. */
export function PitchSection({ element, trackId }: { element: TimelineElement; trackId: string }) {
	const editor = useEditor();
	const { t } = useI18n();
	const param = getElementParam({ element, key: "pitch" });
	if (!param || !("params" in element)) return null;
	const pitch = pitchShift(element.params);
	const set = (value: number) => {
		editor.timeline.updateElements({ updates: [{ trackId, elementId: element.id, patch: { params: { pitch: value } } }] });
	};
	return (
		<Section sectionKey="pitch" className="border-t">
			<SectionContent className="flex flex-col gap-2 pt-4">
				<div title={t("pitch.hint")}>
					<ElementParamField element={element} trackId={trackId} param={param} baseValue={pitch} />
				</div>
				<div className="grid grid-cols-4 gap-1.5" role="group" aria-label={t("pitch.voices")}>
					{(Object.keys(PITCH_PRESETS) as PitchPreset[]).map((preset) => {
						const on = pitch === PITCH_PRESETS[preset];
						return (
							<Button
								key={preset}
								variant={on ? "secondary" : "outline"}
								size="sm"
								className="px-1 text-xs"
								aria-pressed={on}
								disabled={!!element.locked}
								data-pitch-preset={preset}
								onClick={() => set(on ? 0 : PITCH_PRESETS[preset])}
							>
								{t(LABELS[preset])}
							</Button>
						);
					})}
				</div>
			</SectionContent>
		</Section>
	);
}
