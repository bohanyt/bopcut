import { useId, useRef, useState } from "react";
import { useI18n } from "@/i18n/provider";
import { toast } from "sonner";
import { useEditor } from "@/editor/use-editor";
import { NumberField } from "@/components/ui/number-field";
import { Switch } from "@/components/ui/switch";
import { HugeiconsIcon } from "@hugeicons/react";
import { DashboardSpeed02Icon } from "@hugeicons/core-free-icons";
import { buildConstantRetime } from "@/retime";
import {
	DEFAULT_RETIME_RATE,
	MIN_RETIME_RATE,
	MAX_RETIME_RATE,
	clampRetimeRate,
	canMaintainPitch,
} from "@/retime/rate";
import type { AudioElement, VideoElement } from "@/timeline";
import {
	Section,
	SectionContent,
	SectionField,
	SectionFields,
	SectionHeader,
	SectionTitle,
} from "@/components/section";
import { usePropertyDraft } from "@/components/editor/panels/properties/hooks/use-property-draft";
import { ParamSlider } from "@/components/editor/panels/properties/components/property-param-field";
import type { SliderScale } from "@/params/slider-scale";
import {
	formatNumberForDisplay,
	getFractionDigitsForStep,
	parseDecimalInput,
	snapToStep,
} from "@/utils/math";

const SPEED_STEP = 0.01;
const SPEED_FRACTION_DIGITS = getFractionDigitsForStep({ step: SPEED_STEP });
/** How the speed field scrubs: finer below 1x. */
export const SPEED_SCRUB_RANGES = [
	{ from: 0.01, to: 1, pixelsPerUnit: 160 },
	{ from: 1, to: 5, pixelsPerUnit: 48 },
] as const;
// Each doubling of speed takes the same travel, with 1x marked; typing still reaches the whole range.
const SPEED_SLIDER: SliderScale = { min: 0.1, max: MAX_RETIME_RATE, curve: "log" };

export function rateToDisplay({ rate }: { rate: number }): string {
	return formatNumberForDisplay({
		value: rate,
		fractionDigits: SPEED_FRACTION_DIGITS,
	});
}

const snapRate = ({ value }: { value: number }) =>
	clampRetimeRate({ rate: snapToStep({ value, step: SPEED_STEP }) });

export function parseSpeedInput({ input }: { input: string }): number | null {
	const parsed = parseDecimalInput({ input });
	return parsed === null ? null : snapRate({ value: parsed });
}

export function buildRetime({
	rate,
	maintainPitch,
}: {
	rate: number;
	maintainPitch: boolean;
}) {
	if (rate === DEFAULT_RETIME_RATE && !maintainPitch) return undefined;
	return buildConstantRetime({ rate, maintainPitch });
}

export function SpeedTab({
	element,
	trackId,
}: {
	element: AudioElement | VideoElement;
	trackId: string;
}) {
	const { t } = useI18n();
	const editor = useEditor();
	const pitchId = useId();
	const rate = clampRetimeRate({
		rate: element.retime?.rate ?? DEFAULT_RETIME_RATE,
	});
	const isPitchPreserveAvailable = canMaintainPitch({ rate });
	const maintainPitch = element.retime?.maintainPitch === true;

	const commitRetime = ({
		rate: nextRate,
		maintainPitch: nextMaintainPitch,
	}: {
		rate: number;
		maintainPitch: boolean;
	}) => {
		const result = editor.timeline.updateElementRetime({
			trackId,
			elementId: element.id,
			retime: buildRetime({ rate: nextRate, maintainPitch: nextMaintainPitch }),
		});
		if (result === "overlap") toast.warning(t("properties.speedOverlap"));
		if (result === "locked") toast.warning(t("properties.speedLocked"));
	};

	// The speed under the slider's thumb while it moves; the field follows it.
	const [sliding, setSliding] = useState<number | null>(null);
	const slid = useRef<number | null>(null);
	const slideTo = (next: number) => {
		const nextRate = snapRate({ value: next });
		slid.current = nextRate;
		editor.timeline.previewElementRetime({
			trackId,
			elementId: element.id,
			retime: buildRetime({ rate: nextRate, maintainPitch }),
		});
	};

	const speedDraft = usePropertyDraft({
		displayValue: rateToDisplay({ rate }),
		parse: (input) => parseSpeedInput({ input }),
		onPreview: (nextRate) => {
			editor.timeline.previewElementRetime({
				trackId,
				elementId: element.id,
				retime: buildRetime({ rate: nextRate, maintainPitch }),
			});
		},
		onCommit: (nextRate) => commitRetime({ rate: nextRate, maintainPitch }),
		onInvalid: () => editor.timeline.discardPreview(),
	});

	return (
		<Section collapsible sectionKey={`${element.id}:speed`}>
			<SectionHeader>
				<SectionTitle>{t("properties.speed")}</SectionTitle>
			</SectionHeader>
			<SectionContent>
				<SectionFields>
					<SectionField label={t("properties.speed")}>
						<div className="flex items-center gap-2">
							<ParamSlider
								label={t("properties.speed")}
								scale={SPEED_SLIDER}
								step={SPEED_STEP}
								value={rate}
								detent={DEFAULT_RETIME_RATE}
								format={(next) => `${formatNumberForDisplay({ value: snapRate({ value: next }), maxFractionDigits: SPEED_FRACTION_DIGITS })}x`}
								onSliding={setSliding}
								onSlide={slideTo}
								onCommit={() => {
									const nextRate = slid.current;
									slid.current = null;
									if (nextRate !== null) commitRetime({ rate: nextRate, maintainPitch });
								}}
								onReset={() => commitRetime({ rate: DEFAULT_RETIME_RATE, maintainPitch })}
							/>
							<div className="w-24 shrink-0">
								<NumberField
									icon={<HugeiconsIcon icon={DashboardSpeed02Icon} />}
									aria-label={t("properties.speed")}
									value={sliding !== null ? rateToDisplay({ rate: snapRate({ value: sliding }) }) : speedDraft.displayValue}
									suffix="x"
									scrubRanges={SPEED_SCRUB_RANGES}
									scrubClamp={{ min: MIN_RETIME_RATE, max: MAX_RETIME_RATE }}
									onFocus={speedDraft.onFocus}
									onChange={speedDraft.onChange}
									onBlur={speedDraft.onBlur}
									onKeyDown={speedDraft.onKeyDown}
									onScrub={speedDraft.scrubTo}
									onScrubEnd={speedDraft.commitScrub}
									onScrubCancel={speedDraft.cancelScrub}
									beginScrubGesture={editor.timeline.beginPreviewGesture}
									onReset={() =>
										commitRetime({ rate: DEFAULT_RETIME_RATE, maintainPitch })
									}
									isDefault={rate === DEFAULT_RETIME_RATE}
								/>
							</div>
						</div>
					</SectionField>
					<div className="flex items-center justify-between">
						<label htmlFor={pitchId} className="text-sm">{t("properties.pitchFollowsSpeed")}</label>
						<Switch
							id={pitchId}
							checked={!maintainPitch}
							disabled={!isPitchPreserveAvailable}
							onCheckedChange={(checked) =>
								commitRetime({ rate, maintainPitch: !checked })
							}
						/>
					</div>
				</SectionFields>
			</SectionContent>
		</Section>
	);
}
