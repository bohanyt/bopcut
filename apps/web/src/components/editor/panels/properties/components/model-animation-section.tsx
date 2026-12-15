"use client";

// The 3D model file's own animations: which one plays (or all together), played or held on one frame,
// how it goes on past its end, its speed and where it starts (see model3d/animation-time). Shown only
// for a model that has animations.
import { useEffect, useState } from "react";
import { Section, SectionContent, SectionFields, SectionHeader, SectionTitle } from "@/components/section";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { MediaAsset } from "@/media/types";
import { loadModelTools } from "@/model3d/graphics";
import { model3dParams, writeElementParamValue } from "@/params/registry";
import type { ImageElement } from "@/timeline";
import { ElementParamField } from "./element-params-tab";

/** The settings this section shows, so the 3D tab's other sections leave them out. */
export const MODEL3D_ANIMATION_KEYS = ["modelAnimation", "modelAnimationName", "modelAnimationLoop", "modelAnimationSpeed", "modelAnimationStart"] as const;

/** List items are named by place, as an animation may have any name: "all" is all of them together. */
const ALL = "all";
const itemOf = (index: number) => `animation:${index}`;

/** The list item for the stored name: a name the file does not have plays them all, as the renderer does. */
export function animationItem(names: readonly string[], stored: unknown): string {
	const index = typeof stored === "string" ? names.indexOf(stored) : -1;
	return index >= 0 ? itemOf(index) : ALL;
}

/** The name to store for a list item ("" for all of them). */
export function animationNameOf(names: readonly string[], item: string): string {
	return names.find((_, index) => itemOf(index) === item) ?? "";
}

export function ModelAnimationSection({ element, trackId, mediaAsset }: { element: ImageElement; trackId: string; mediaAsset: MediaAsset }) {
	const [names, setNames] = useState<string[] | null>(null);
	useEffect(() => {
		let live = true;
		setNames(null);
		loadModelTools().then(({ modelAnimationNames }) => modelAnimationNames(mediaAsset.id, mediaAsset.file)).then(
			(found) => { if (live) setNames(found); },
			() => { if (live) setNames([]); },
		);
		return () => { live = false; };
	}, [mediaAsset.id, mediaAsset.file]);
	return names?.length ? <ModelAnimationFields element={element} trackId={trackId} names={names} /> : null;
}

/** The section for a model whose animations are `names`. */
export function ModelAnimationFields({ element, trackId, names }: { element: ImageElement; trackId: string; names: string[] }) {
	const { t } = useI18n();
	const editor = useEditor();
	const param = (key: (typeof MODEL3D_ANIMATION_KEYS)[number]) => model3dParams.find((definition) => definition.key === key)!;
	const field = (key: (typeof MODEL3D_ANIMATION_KEYS)[number]) => {
		const definition = param(key);
		return <ElementParamField key={`${element.id}:${key}`} element={element} trackId={trackId} param={definition} baseValue={element.params[key] ?? definition.default} />;
	};
	const chosen = animationItem(names, element.params.modelAnimationName);
	const choose = (item: string) => {
		const next = writeElementParamValue({ element, param: param("modelAnimationName"), value: animationNameOf(names, item) });
		if ("params" in next) editor.timeline.updateElements({ updates: [{ trackId, elementId: element.id, patch: { params: next.params } }] });
	};
	const playing = element.params.modelAnimation !== "still";

	return (
		<Section sectionKey={`${element.id}:model-animation`} collapsible defaultOpen className="border-t">
			<SectionHeader>
				<SectionTitle>{t("properties.modelAnimation")}</SectionTitle>
			</SectionHeader>
			<SectionContent>
				<SectionFields>
					{field("modelAnimation")}
					<div className="flex flex-col gap-1.5" data-model-animation>
						<Label>{t("params.modelAnimationName")}</Label>
						<Select value={chosen} onValueChange={choose}>
							<SelectTrigger className="w-full" aria-label={t("params.modelAnimationName")}>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value={ALL}>{t("properties.modelAnimationAll")}</SelectItem>
								{names.map((name, i) => (
									<SelectItem key={name} value={itemOf(i)}>{name}</SelectItem>
								))}
							</SelectContent>
						</Select>
					</div>
					{playing && field("modelAnimationLoop")}
					{playing && field("modelAnimationSpeed")}
					{field("modelAnimationStart")}
				</SectionFields>
			</SectionContent>
		</Section>
	);
}
