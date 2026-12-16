"use client";

// The words and letters of text in 3D, each moved on its own: pick a word, then the whole of it or one of
// its letters, and move, turn and scale that with the usual fields and keyframes.
import { useMemo, useState } from "react";
import { Undo2 } from "lucide-react";
import { ElementParamField } from "@/components/editor/panels/properties/components/element-params-tab";
import { Section, SectionContent, SectionFields, SectionHeader, SectionTitle } from "@/components/section";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { movedParts, PART_CHANNELS, type PartChannel, partParamDefinition } from "@/model3d/parts";
import type { ElementParamDefinition } from "@/params/registry";
import type { TextElement } from "@/timeline";
import { cn } from "@/utils/ui";
import { listTextParts, putBack } from "../parts";

/** A part's setting as a letter has it: its place is in canvas pixels. */
function letterParam(part: string, channel: PartChannel): ElementParamDefinition {
	const param = partParamDefinition(part, channel);
	return channel.startsWith("position") && param.type === "number" ? { ...param, step: 1, scrubPerPixel: 2, slider: { min: -500, max: 500, detent: 0 } } : param;
}

export function TextPartsSection({ element, trackId }: { element: TextElement; trackId: string }) {
	const { t } = useI18n();
	const editor = useEditor();
	const canvasHeight = useEditor((e) => e.project.getCanvasSizeOrNull()?.height ?? 0);
	const words = useMemo(() => (canvasHeight > 0 ? listTextParts(element, canvasHeight) : []), [element, canvasHeight]);
	const moved = movedParts(element);
	const [picked, setPicked] = useState<string | null>(null);
	const all = words.flatMap((word) => [word, ...word.letters]);
	// The one picked, as long as the text has it; else the first that is moved, else the first word.
	const part = all.find(({ name }) => name === picked) ?? all.find(({ name }) => moved.has(name)) ?? all[0];
	const word = words.find((one) => one === part || one.letters.some((letter) => letter === part));
	const restore = (name?: string) =>
		editor.timeline.updateElements({ updates: [{ trackId, elementId: element.id, patch: putBack(element, name) }] });
	const wordName = (one: { number: number; text: string }) => t("text3d.word", { number: one.number, text: one.text });
	const letterName = (one: { number: number; text: string }) => t("text3d.letter", { number: one.number, text: one.text });

	const tile = ({ name, label, shown, changed, pressed }: { name: string; label: string; shown: string; changed: boolean; pressed: boolean }) => (
		<button
			key={name}
			type="button"
			data-text-part={name}
			aria-pressed={pressed}
			aria-label={changed ? `${label} ${t("text3d.changed")}` : label}
			title={label}
			onClick={() => setPicked(name)}
			className={cn(
				"focus-visible:ring-ring relative flex h-8 min-w-8 max-w-full cursor-pointer items-center justify-center rounded-sm border px-2 text-sm outline-none focus-visible:ring-2 pointer-coarse:h-10 pointer-coarse:min-w-10",
				pressed ? "border-primary bg-accent font-medium" : "hover:bg-accent/60",
			)}
		>
			<span className="truncate">{shown}</span>
			{changed && <span aria-hidden className="bg-primary absolute top-0.5 right-0.5 size-1.5 rounded-full" />}
		</button>
	);

	return (
		<Section sectionKey={`${element.id}:text-parts`} collapsible defaultOpen={moved.size > 0} className="border-t">
			<SectionHeader>
				<SectionTitle>{t("text3d.parts")}</SectionTitle>
			</SectionHeader>
			<SectionContent>
				{!part || !word ? (
					<p className="text-muted-foreground text-xs">{t("text3d.noWords")}</p>
				) : (
					<SectionFields>
						<div className="flex flex-col gap-1.5">
							<Label>{t("text3d.words")}</Label>
							<div role="group" aria-label={t("text3d.words")} className="-m-0.5 flex max-h-40 flex-wrap gap-1.5 overflow-y-auto p-0.5" data-text-words>
								{words.map((one) => tile({
									name: one.name, label: wordName(one), shown: one.text, pressed: one === word,
									changed: moved.has(one.name) || one.letters.some(({ name }) => moved.has(name)),
								}))}
							</div>
						</div>
						<div className="flex flex-col gap-1.5">
							<Label>{t("text3d.letters")}</Label>
							<div role="group" aria-label={t("text3d.letters")} className="-m-0.5 flex max-h-40 flex-wrap gap-1.5 overflow-y-auto p-0.5" data-text-letters>
								{tile({ name: word.name, label: t("text3d.wholeWord"), shown: t("text3d.wholeWord"), pressed: part === word, changed: moved.has(word.name) })}
								{word.letters.map((one) => tile({ name: one.name, label: letterName(one), shown: one.text, pressed: one === part, changed: moved.has(one.name) }))}
							</div>
						</div>
						<div className="flex min-h-7 items-center justify-between gap-2">
							<p className="min-w-0 truncate text-sm font-medium" data-text-part-name>{part === word ? wordName(part) : letterName(part)}</p>
							{moved.has(part.name) && (
								<Button variant="ghost" size="sm" className="shrink-0 pointer-coarse:h-10" data-text-part-back onClick={() => restore(part.name)}>
									<Undo2 aria-hidden />
									{t("text3d.putBack")}
								</Button>
							)}
						</div>
						{PART_CHANNELS.map((channel) => {
							const param = letterParam(part.name, channel);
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
				{/* Also for parts the text no longer has, after its words changed. */}
				{[...moved].some((name) => name !== part?.name) && (
					<Button variant="outline" size="sm" className="mt-3.5 w-full pointer-coarse:h-10" data-text-parts-back onClick={() => restore()}>
						{t("text3d.putAllBack")}
					</Button>
				)}
			</SectionContent>
		</Section>
	);
}
