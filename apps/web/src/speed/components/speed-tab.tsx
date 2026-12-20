import { useId, useRef, useState } from "react";
import { useI18n } from "@/i18n/provider";
import { useEditor } from "@/editor/use-editor";
import { lockedRefs } from "@/timeline/lock";
import { NumberField } from "@/components/ui/number-field";
import { Switch } from "@/components/ui/switch";
import { HugeiconsIcon } from "@hugeicons/react";
import { ArrowTurnBackwardIcon, DashboardSpeed02Icon } from "@hugeicons/core-free-icons";
import { Button } from "@/components/ui/button";
import { useClipToolRuns } from "@/editing/clip-tool";
import { reverseClip } from "@/editing/reverse-clip";
import { hasSpeedRamp } from "@/retime/curve";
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
import { commitRetime as commitClipRetime } from "./commit-retime";
import { buildRetime, parseSpeedInput, rateToDisplay, SPEED_SCRUB_RANGES, SPEED_STEP, snapRate, speedLabel } from "./speed-input";
import { SpeedRampSection } from "./speed-ramp";

// Each doubling of speed takes the same travel, with 1x marked; typing still reaches the whole range.
const SPEED_SLIDER: SliderScale = { min: 0.1, max: MAX_RETIME_RATE, curve: "log" };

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
	const reversing = useClipToolRuns((state) => state.running.includes(element.id));
	// A locked clip (or one on a locked track) keeps its source, so there is nothing to reverse it into.
	const locked = useEditor((e) => {
		const tracks = e.scenes.getActiveSceneOrNull()?.tracks;
		return !!tracks && lockedRefs(tracks, [{ trackId, elementId: element.id }]).length > 0;
	});
	const rate = clampRetimeRate({
		rate: element.retime?.rate ?? DEFAULT_RETIME_RATE,
	});
	const isPitchPreserveAvailable = canMaintainPitch({ rate });
	const maintainPitch = element.retime?.maintainPitch === true;
	// A ramp has no one speed: the field says so instead of a number, and setting one replaces the ramp.
	const ramp = hasSpeedRamp(element.retime) ? element.retime : null;
	const ramped = ramp !== null;

	const commitRetime = ({
		rate: nextRate,
		maintainPitch: nextMaintainPitch,
	}: {
		rate: number;
		maintainPitch: boolean;
	}) => {
		commitClipRetime({
			editor,
			clip: { trackId, elementId: element.id },
			retime: buildRetime({ rate: nextRate, maintainPitch: nextMaintainPitch }),
			t,
		});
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
		displayValue: ramped ? "" : rateToDisplay({ rate }),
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
	// The speed under the field's handle while it is dragged over a ramp, which shows no number of its own.
	const [scrubbed, setScrubbed] = useState<number | null>(null);
	const moving = sliding !== null ? snapRate({ value: sliding }) : ramped ? scrubbed : null;
	const shownSpeed = moving !== null ? rateToDisplay({ rate: moving }) : speedDraft.displayValue;

	return (
		<>
			<Section collapsible sectionKey={`${element.id}:speed`}>
				<SectionHeader>
					<SectionTitle>{t("properties.speed")}</SectionTitle>
				</SectionHeader>
				<SectionContent>
					<SectionFields>
						<SectionField label={t("properties.speed")}>
							<div className="flex items-center gap-2">
								{!ramped && (
									<ParamSlider
										label={t("properties.speed")}
										scale={SPEED_SLIDER}
										step={SPEED_STEP}
										value={rate}
										detent={DEFAULT_RETIME_RATE}
										format={(next) => speedLabel(snapRate({ value: next }))}
										onSliding={setSliding}
										onSlide={slideTo}
										onCommit={() => {
											const nextRate = slid.current;
											slid.current = null;
											if (nextRate !== null) commitRetime({ rate: nextRate, maintainPitch });
										}}
										onReset={() => commitRetime({ rate: DEFAULT_RETIME_RATE, maintainPitch })}
									/>
								)}
								<div className={ramped ? "min-w-0 flex-1" : "w-24 shrink-0"}>
									<NumberField
										icon={<HugeiconsIcon icon={DashboardSpeed02Icon} />}
										aria-label={t("properties.speed")}
										value={shownSpeed}
										placeholder={ramped ? t("properties.speedRamp") : undefined}
										// No "x" over the placeholder.
										suffix={shownSpeed ? "x" : undefined}
										scrubRanges={SPEED_SCRUB_RANGES}
										scrubClamp={{ min: MIN_RETIME_RATE, max: MAX_RETIME_RATE }}
										onFocus={speedDraft.onFocus}
										onChange={speedDraft.onChange}
										onBlur={speedDraft.onBlur}
										onKeyDown={speedDraft.onKeyDown}
										// A ramp shows no number: a drag starts from the clip's own speed.
										scrubStart={rate}
										onScrub={(value) => {
											setScrubbed(parseSpeedInput({ input: String(value) }));
											speedDraft.scrubTo(value);
										}}
										onScrubEnd={() => {
											setScrubbed(null);
											speedDraft.commitScrub();
										}}
										onScrubCancel={() => {
											setScrubbed(null);
											speedDraft.cancelScrub();
										}}
										beginScrubGesture={editor.timeline.beginPreviewGesture}
										onReset={() =>
											commitRetime({ rate: DEFAULT_RETIME_RATE, maintainPitch })
										}
										isDefault={!ramped && rate === DEFAULT_RETIME_RATE}
									/>
								</div>
							</div>
							{ramped && <p className="text-muted-foreground text-xs" data-speed-replaces-ramp="">{t("properties.rampReplaces")}</p>}
						</SectionField>
						<div className="flex items-center justify-between">
							<label htmlFor={pitchId} className="text-sm">{t("properties.pitchFollowsSpeed")}</label>
							<Switch
								id={pitchId}
								checked={!maintainPitch}
								disabled={!isPitchPreserveAvailable}
								onCheckedChange={(checked) => {
									if (ramp) commitClipRetime({ editor, clip: { trackId, elementId: element.id }, retime: { ...ramp, maintainPitch: !checked }, t });
									else commitRetime({ rate, maintainPitch: !checked });
								}}
							/>
						</div>
						{/* As CapCut, Filmora and Premiere have it, next to the speed: a backwards copy that the clip plays. */}
						{element.type === "video" && (
							<div className="flex flex-col gap-1">
								<Button variant="outline" size="sm" className="w-fit gap-1.5" disabled={reversing || locked} data-speed-reverse=""
									onClick={() => void reverseClip({ editor, clip: { trackId, elementId: element.id } })}>
									<HugeiconsIcon icon={ArrowTurnBackwardIcon} />
									{t("reverse.menu")}
								</Button>
								<p className="text-muted-foreground text-xs">{t("reverse.hint")}</p>
							</div>
						)}
					</SectionFields>
				</SectionContent>
			</Section>
			<SpeedRampSection key={element.id} element={element} trackId={trackId} />
		</>
	);
}
