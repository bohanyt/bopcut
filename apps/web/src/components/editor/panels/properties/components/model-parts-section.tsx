"use client";

// The parts of a 3D model, each moved on its own: pick a part (a named node of the file), then move,
// turn and scale it with the usual fields and keyframes (see model3d/parts).
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { usePoseStore } from "@/model3d/pose-store";
import { Section, SectionContent, SectionFields, SectionHeader, SectionTitle } from "@/components/section";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useI18n } from "@/i18n/provider";
import type { MediaAsset } from "@/media/types";
import { loadModelTools } from "@/model3d/graphics";
import { PART_CHANNELS, parsePartKey, partParamDefinition } from "@/model3d/parts";
import type { ImageElement } from "@/timeline";
import { ElementParamField } from "./element-params-tab";

/** The parts a clip moves: those with a value set or keyframes. */
export function movedParts(element: Pick<ImageElement, "params" | "animations">): Set<string> {
	const keys = [...Object.keys(element.params), ...Object.keys(element.animations ?? {})];
	return new Set(keys.flatMap((key) => {
		const part = parsePartKey(key);
		return part ? [part.name] : [];
	}));
}

export function ModelPartsSection({ element, trackId, mediaAsset }: { element: ImageElement; trackId: string; mediaAsset: MediaAsset }) {
	const { t } = useI18n();
	const [names, setNames] = useState<string[] | null>(null);
	const [chosen, setChosen] = useState<string | null>(null);
	useEffect(() => {
		let live = true;
		setNames(null);
		loadModelTools().then(({ modelPartNames }) => modelPartNames(mediaAsset.id, mediaAsset.file)).then(
			(found) => { if (live) setNames(found); },
			() => { if (live) setNames([]); },
		);
		return () => { live = false; };
	}, [mediaAsset.id, mediaAsset.file]);
	const moved = movedParts(element);
	const pose = usePoseStore();
	const posing = pose.elementId === element.id;
	// While posing, the part picked in the preview is the one shown here.
	const picked = posing ? pose.part : chosen;
	const part = picked && names?.includes(picked) ? picked : names?.find((name) => moved.has(name)) ?? names?.[0] ?? null;
	const choose = (name: string) => {
		setChosen(name);
		if (posing) pose.setPart(name);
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
						<div className="flex flex-col gap-1.5" data-model-parts>
							<Label>{t("properties.modelPart")}</Label>
							<Select value={part} onValueChange={choose}>
								<SelectTrigger className="w-full" aria-label={t("properties.modelPart")}>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									{names.map((name) => (
										<SelectItem key={name} value={name}>
											{moved.has(name) ? `${name} •` : name}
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
							{posing && <p className="text-muted-foreground text-xs">{t("properties.modelPoseHint")}</p>}
						</div>
						{PART_CHANNELS.map((channel) => {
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
					</SectionFields>
				)}
			</SectionContent>
		</Section>
	);
}
