"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { Section, SectionContent, SectionField, SectionFields, SectionHeader, SectionTitle } from "@/components/section";
import { PropertyParamField } from "@/components/editor/panels/properties/components/property-param-field";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { NumberParamDefinition, ParamValue } from "@/params";
import { calculateTotalDuration } from "@/timeline";
import { isLockedElement } from "@/timeline/lock";
import type { CompoundElement, ElementRef, TScene } from "@/timeline/types";
import { mediaTimeFromSeconds, mediaTimeToSeconds } from "@/wasm";
import { fillByPerson, fitByPerson, pictureFit, sharedTemplateFields } from "../fields";
import { TemplateGone } from "../own-types";
import { isWholeTemplate, stretchedContent, stretchTemplate } from "../stretch";
import { useTemplateFocus } from "../focus";
import { saveAsTemplate } from "./save-template-host";

/** The templates these clips show, again when one changes, with the names of a design in the language of the interface. */
function useTemplates(sceneIds: readonly string[]): TScene[] {
	const { scenes } = useEditor();
	const { locale } = useI18n();
	const [names, setNames] = useState<typeof import("../names") | null>(null);
	useEffect(() => {
		// Without them the names stay as they were stored.
		void import("../names").then(setNames, () => {});
	}, []);
	const subscribe = useCallback((listener: () => void) => scenes.subscribe(listener), [scenes]);
	const all = useSyncExternalStore(subscribe, () => scenes.getScenes(), () => scenes.getScenes());
	const found = all.filter(({ id, template }) => template && sceneIds.includes(id));
	return names ? found.map((content) => names.localizeTemplate(content, locale)) : found;
}

const FITS = [["contain", "properties.fit", "template.pictureFit"], ["cover", "properties.fill", "template.pictureFill"]] as const;

/** Whether the picture of a field is whole in its box or covers it. */
function PictureFit({ contents, fieldId }: { contents: readonly TScene[]; fieldId: string }) {
	const { t } = useI18n();
	const { timeline } = useEditor();
	const now = pictureFit(contents, fieldId);
	if (now === undefined) return null;
	return (
		<ToggleGroup
			type="single"
			size="sm"
			value={now ?? ""}
			aria-label={t("params.boxFit")}
			className="gap-0.5"
			onValueChange={(chosen) => {
				const fit = FITS.find(([value]) => value === chosen)?.[0];
				if (fit) timeline.changeTemplates({ sceneIds: contents.map(({ id }) => id), change: (content) => fitByPerson(content, fieldId, fit) });
			}}
		>
			{FITS.map(([value, label, hint]) => <ToggleGroupItem key={value} value={value} title={t(hint)} className="h-6 px-2 text-xs">{t(label)}</ToggleGroupItem>)}
		</ToggleGroup>
	);
}

/** What can be filled in: one field for each that all of these templates have, and it fills in all of them. */
function TemplateFields({ contents }: { contents: readonly TScene[] }) {
	const { t } = useI18n();
	const { timeline } = useEditor();
	const sceneIds = contents.map(({ id }) => id);
	return sharedTemplateFields(contents).map(({ field, kind, param, value, animated }) => (
		animated ? (
			<SectionField key={field.id} label={field.name}>
				<p className="text-muted-foreground text-xs">{t("template.animated")}</p>
			</SectionField>
		) : (
			<PropertyParamField
				key={field.id}
				param={param}
				name={field.name}
				value={value ?? (kind === "text" ? "" : param.default)}
				placeholder={value === null ? t("template.mixed") : undefined}
				afterLabel={
					kind === "picture" ? value !== "" && <PictureFit contents={contents} fieldId={field.id} />
						: value === null && kind !== "text" && <span className="text-muted-foreground text-xs">{t("template.mixed")}</span>
				}
				shortText
				onPreview={(next: ParamValue) => timeline.previewTemplates({ sceneIds, change: (content) => fillByPerson(content, { [field.id]: next }) })}
				onCommit={() => timeline.commitPreview()}
			/>
		)
	));
}

/** Less would leave nothing to make longer again. */
const SHORTEST = 0.1;
const timingParam = (key: "in" | "out", seconds: number): NumberParamDefinition => ({
	key, type: "number", labelKey: key === "in" ? "template.start" : "template.end",
	default: seconds, min: SHORTEST, max: 10, step: 0.05, slider: { max: 2 }, keyframable: false,
});

/** How long the start and the end are: they keep it when the clip is made longer or shorter. */
function TemplateTiming({ content, element }: { content: TScene; element: CompoundElement }) {
	const { t } = useI18n();
	const editor = useEditor();
	const { template } = content;
	if (!template) return null;
	const scenes = editor.scenes.getScenes();
	const sides = (["in", "out"] as const).filter((side) => template[side] > 0);
	const note = stretchedContent(scenes, element) ? null : isWholeTemplate(scenes, element) ? "template.mediaNote" : "template.partNote";
	return (
		<Section sectionKey={`${element.id}:template-timing`} collapsible defaultOpen={false}>
			<SectionHeader>
				<SectionTitle>{t("template.timing")}</SectionTitle>
			</SectionHeader>
			<SectionContent>
				<SectionFields>
					{sides.map((side) => {
						const seconds = Math.round(mediaTimeToSeconds({ time: template[side] }) * 1000) / 1000;
						return (
							<PropertyParamField
								key={side}
								param={timingParam(side, seconds)}
								value={seconds}
								suffix="s"
								onPreview={(next) => editor.timeline.previewTemplates({
									sceneIds: [content.id],
									change: (scene) => (scene.template ? stretchTemplate(scene, calculateTotalDuration({ tracks: scene.tracks }), {
										in: scene.template.in, out: scene.template.out, [side]: mediaTimeFromSeconds({ seconds: Number(next) }),
									}) : scene),
								})}
								onCommit={() => editor.timeline.commitPreview()}
							/>
						);
					})}
					<p className="text-muted-foreground text-xs">{t(note ?? "template.timingHint")}</p>
				</SectionFields>
			</SectionContent>
		</Section>
	);
}

/** The first tab of a clip that is a template: what to fill in, then its timing and what is inside. */
export function TemplateTab({ element, trackId }: { element: CompoundElement; trackId: string }) {
	const { t, locale } = useI18n();
	const editor = useEditor();
	const [content] = useTemplates([element.sceneId]);
	const fields = useRef<HTMLDivElement>(null);
	const focusWanted = useTemplateFocus((state) => state.elementId === element.id);
	useEffect(() => {
		if (!focusWanted) return;
		useTemplateFocus.setState({ elementId: null });
		const text = fields.current?.querySelector("textarea");
		text?.focus();
		text?.select();
	}, [focusWanted]);
	if (!content?.template) return null;
	const { template } = content;

	const reset = async () => {
		const { resetTemplate } = await import("../reset");
		const now = () => editor.scenes.getScenes().find(({ id }) => id === content.id);
		const before = now();
		const after = before && await resetTemplate({ editor, scene: before, locale });
		if (!after) return;
		// Changed meanwhile: the person went on with it.
		if (now() === before) editor.timeline.changeTemplates({ sceneIds: [content.id], change: () => after.scene }, after.added);
		else after.drop();
	};

	return (
		<>
			<Section sectionKey={`${element.id}:template`}>
				<SectionHeader>
					<SectionTitle>{template.name}</SectionTitle>
				</SectionHeader>
				<SectionContent>
					<div ref={fields} data-template-fields>
						<SectionFields>
							<TemplateFields contents={[content]} />
						</SectionFields>
					</div>
				</SectionContent>
			</Section>
			<TemplateTiming content={content} element={element} />
			<div className="flex flex-wrap gap-2 p-4">
				<Button size="sm" variant="secondary" className="flex-1" onClick={() => void editor.scenes.enterCompound({ trackId, elementId: element.id })}>
					{t("common.open")}
				</Button>
				<Button size="sm" variant="secondary" className="flex-1" onClick={() => editor.timeline.ungroupCompound({ trackId, elementId: element.id })}>
					{t("timeline.breakApart")}
				</Button>
				<Button size="sm" variant="secondary" className="flex-1" data-save-as-template onClick={() => saveAsTemplate({ editor, clips: [{ trackId, elementId: element.id }], t })}>
					{t("template.save")}
				</Button>
				{template.from && (
					<Button size="sm" variant="secondary" className="flex-1" onClick={() => void reset().catch((error: unknown) => toast.error(t(error instanceof TemplateGone ? "template.gone" : "template.loadFailed")))}>
						{t("template.reset")}
					</Button>
				)}
			</div>
		</>
	);
}

/** With several templates selected: the fields they share, each changed in all of them as one Undo step. */
export function MultiTemplateSection({ refs }: { refs: readonly ElementRef[] }) {
	const { t } = useI18n();
	const editor = useEditor();
	const clips = editor.timeline.getElementsWithTracks({ elements: [...refs] })
		.flatMap(({ track, element }) => (element.type === "compound" && !isLockedElement(track, element) ? [element.sceneId] : []));
	const contents = useTemplates(clips);
	if (contents.length < 2 || sharedTemplateFields(contents).length === 0) return null;
	return (
		<Section sectionKey="templates-selected">
			<SectionHeader>
				<SectionTitle>{t("template.selected", { count: contents.length })}</SectionTitle>
			</SectionHeader>
			<SectionContent>
				<SectionFields>
					<TemplateFields key={contents.map(({ id }) => id).join()} contents={contents} />
				</SectionFields>
			</SectionContent>
		</Section>
	);
}
