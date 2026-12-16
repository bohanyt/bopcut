"use client";

import { useI18n } from "@/i18n/provider";
import { useEditor } from "@/editor/use-editor";
import { Button } from "@/components/ui/button";
import {
	Section,
	SectionContent,
	SectionField,
	SectionFields,
	SectionHeader,
	SectionTitle,
} from "@/components/section";
import { MulticamSettings } from "@/multicam/components/multicam-settings";
import { useMulticamScene } from "@/multicam/components/use-multicam-scene";
import type { CompoundElement } from "@/timeline";
import { NameField } from "./name-field";

export function CompoundTab({
	element,
	trackId,
}: {
	element: CompoundElement;
	trackId: string;
}) {
	const { t } = useI18n();
	const editor = useEditor();
	const multicam = useMulticamScene(element.sceneId);

	const rename = (name: string) => {
		const scene = editor.scenes.getScenes().find(({ id }) => id === element.sceneId);
		if (scene?.kind === "compound" && scene.name !== name) {
			editor.timeline.renameCompound({ sceneId: scene.id, name });
		}
	};

	return (
		<Section sectionKey={`${element.id}:compound`}>
			<SectionHeader>
				<SectionTitle>{t(multicam ? "multicam.clip" : "properties.compound")}</SectionTitle>
			</SectionHeader>
			<SectionContent>
				<SectionFields>
					<SectionField label={t("common.name")}>
						<NameField label={t(multicam ? "multicam.clipName" : "properties.compoundName")} value={element.name} onRename={rename} />
					</SectionField>
					{multicam && <MulticamSettings scene={multicam} piece={element} trackId={trackId} />}
					<div className="flex gap-2">
						<Button
							size="sm"
							variant="secondary"
							className="flex-1"
							onClick={() =>
								void editor.scenes.enterCompound({
									trackId,
									elementId: element.id,
								})
							}
						>
							{t("common.open")}
						</Button>
						<Button
							size="sm"
							variant="secondary"
							className="flex-1"
							title={multicam && t("multicam.makeNormalHint")}
							onClick={() =>
								editor.timeline.ungroupCompound({
									trackId,
									elementId: element.id,
								})
							}
						>
							{t(multicam ? "multicam.makeNormal" : "timeline.breakApart")}
						</Button>
					</div>
					<p className="text-muted-foreground text-xs">
						{t(multicam ? "multicam.clipHint" : "properties.compoundHint")}
					</p>
				</SectionFields>
			</SectionContent>
		</Section>
	);
}
