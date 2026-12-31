"use client";

// The parts of a 3D model, each moved on its own: pick a part (a named node of the file), then move,
// turn and scale it with the usual fields and keyframes (see model3d/parts).
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { usePoseStore } from "@/model3d/pose-store";
import { Section, SectionContent, SectionFields, SectionHeader, SectionTitle } from "@/components/section";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { atRest, getElementLocalTime, resolveAnimationPathValueAtTime } from "@/animation";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { MediaAsset } from "@/media/types";
import { loadModelTools } from "@/model3d/graphics";
import { heldParts } from "@/model3d/hold";
import { movedParts, PART_CHANNELS, PART_SURFACE, partParamDefinition, partParamKey } from "@/model3d/parts";
import type { ImageElement } from "@/timeline";
import { ElementParamField } from "./element-params-tab";
import { ModelFaceFields } from "./model-face-fields";
import { ModelHoldFields } from "./model-hold-fields";
import { ModelMotionButtons, canAct } from "./model-motion-buttons";

export function ModelPartsSection({ element, trackId, mediaAsset }: { element: ImageElement; trackId: string; mediaAsset: MediaAsset }) {
	const { t } = useI18n();
	const editor = useEditor();
	const [names, setNames] = useState<string[] | null>(null);
	// Those with a shape to hide: all but the bones of a rigged model.
	const [drawn, setDrawn] = useState<ReadonlySet<string>>(new Set());
	const [chosen, setChosen] = useState<string | null>(null);
	useEffect(() => {
		let live = true;
		setNames(null);
		loadModelTools().then(({ modelPartNames, modelDrawnParts }) => Promise.all([modelPartNames(mediaAsset.id, mediaAsset.file), modelDrawnParts(mediaAsset.id, mediaAsset.file)])).then(
			([found, shapes]) => {
				if (!live) return;
				setNames(found);
				setDrawn(shapes);
			},
			() => { if (live) setNames([]); },
		);
		return () => { live = false; };
	}, [mediaAsset.id, mediaAsset.file]);
	const moved = new Set([...movedParts(element), ...heldParts(element.params).hands]);
	const pose = usePoseStore();
	const posing = pose.elementId === element.id;
	// While posing, the part picked in the preview is the one shown here, and it stays so afterwards.
	const picked = posing ? pose.part : chosen;
	useEffect(() => { if (posing) setChosen(pose.part); }, [posing, pose.part]);
	const part = picked && names?.includes(picked) ? picked : names?.find((name) => moved.has(name)) ?? names?.[0] ?? null;
	// A part picked here is about to be turned: without posing, a drag in the preview moves the whole model.
	const choose = (name: string) => {
		setChosen(name);
		pose.start(element.id, name, true);
	};
	// The parts hidden at the playhead, read as the list opens: they cannot be picked in the preview.
	const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
	const readHidden = () => {
		const localTime = getElementLocalTime({ timelineTime: editor.playback.getCurrentTime(), elementStartTime: element.startTime, elementDuration: element.duration });
		const animations = atRest(element.animations);
		setHidden(new Set(names?.filter((name) => {
			const propertyPath = partParamKey(name, "visible");
			return resolveAnimationPathValueAtTime({ animations, propertyPath, localTime, fallbackValue: element.params[propertyPath] ?? true }) === false;
		})));
	};
	// Pose mode ends when this clip's settings close (another clip selected, another tab).
	useEffect(() => () => {
		if (usePoseStore.getState().elementId === element.id) usePoseStore.getState().stop();
	}, [element.id]);

	return (
		<Section sectionKey={`${element.id}:model-parts`} collapsible defaultOpen={moved.size > 0} className="border-t">
			<SectionHeader>
				<SectionTitle>{t("properties.modelParts")}</SectionTitle>
			</SectionHeader>
			<SectionContent>
				{names === null ? (
					<p className="text-muted-foreground text-xs">{t("properties.modelPartsLoading")}</p>
				) : !part ? (
					<p className="text-muted-foreground text-xs">{t("properties.modelPartsNone")}</p>
				) : (
					<SectionFields>
						{canAct(names) && <ModelMotionButtons element={element} trackId={trackId} />}
						{names.some((name) => name.startsWith("EyeR_")) && <ModelFaceFields key={mediaAsset.id} element={element} trackId={trackId} mediaAsset={mediaAsset} />}
						<div className="flex flex-col gap-1.5" data-model-parts>
							<Label>{t("properties.modelPart")}</Label>
							<Select value={part} onValueChange={choose} onOpenChange={(open) => { if (open) readHidden(); }}>
								<SelectTrigger className="w-full" aria-label={t("properties.modelPart")}>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									{names.map((name) => (
										// Also the part that is already shown: the list itself only tells of another one.
										<SelectItem key={name} value={name} onPointerUp={(event) => { if (event.pointerType === "mouse" && !event.defaultPrevented) choose(name); }} onClick={() => choose(name)} onKeyDown={(event) => { if (event.key === "Enter") choose(name); }}>
											{hidden.has(name) ? t("properties.modelPartHidden", { name }) : moved.has(name) ? `${name} •` : name}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</div>
						<div className="flex flex-col gap-1.5">
							<Button
								data-model-pose
								variant={posing ? "secondary" : "outline"}
								size="sm"
								aria-pressed={posing}
								onClick={() => (posing ? pose.stop() : pose.start(element.id, part))}
							>
								{t(posing ? "properties.modelPoseStop" : "properties.modelPose")}
							</Button>
							{posing && <p className="text-muted-foreground text-xs">{t(pose.isChosen ? "properties.modelPoseHintChosen" : "properties.modelPoseHint")}</p>}
						</div>
						{[...PART_CHANNELS, ...PART_SURFACE].filter((channel) => (channel !== "visible" && channel !== "wet" && channel !== "puddles") || drawn.has(part)).map((channel) => {
							const param = partParamDefinition(part, channel);
							return (
								<ElementParamField
									key={`${element.id}:${param.key}`}
									element={element}
									trackId={trackId}
									param={param}
									baseValue={element.params[param.key] ?? param.default}
								/>
							);
						})}
						<ModelHoldFields key={`${element.id}:${part}`} element={element} trackId={trackId} mediaAsset={mediaAsset} hand={part} />
					</SectionFields>
				)}
			</SectionContent>
		</Section>
	);
}
