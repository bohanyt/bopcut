"use client";

import { type MouseEvent, useMemo, useState } from "react";
import { DraggableItem } from "@/components/editor/panels/assets/draggable-item";
import { PanelView } from "@/components/editor/panels/assets/views/base-panel";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { StaticMessageKey } from "@/i18n/translate";
import { BUILT_IN_TEMPLATES } from "../built-in";
import type { TemplateDefinition, TemplateGroup } from "../definition";
import { placeTemplate, prepareTemplate } from "../place";

const GROUPS = [
	{ group: "all", label: "common.all" },
	{ group: "names", label: "template.names" },
	{ group: "titles", label: "template.titles" },
	{ group: "cards", label: "template.cards" },
] as const satisfies readonly { group: TemplateGroup | "all"; label: StaticMessageKey }[];

/** Whether each word of `query` is in its name, what it is for or its fields, in either language. */
export function matchesTemplate(definition: TemplateDefinition, query: string): boolean {
	const text = [definition.name, definition.about, ...definition.fields.map(({ name }) => name)].flatMap((words) => Object.values(words)).join(" ").toLowerCase();
	return query.toLowerCase().split(/\s+/).every((word) => text.includes(word));
}

/** A picture of the middle of the design, in a frame as wide or as tall as the Mix. */
export const templateStill = (id: string, tall: boolean) => `/templates/${id}-${tall ? "tall" : "wide"}.webp`;

/**
 * The Templates tab: designs to fill in. `+`, Enter on it or a double-click puts one at the playhead on a layer
 * above the video; a drag puts it where it is dropped. Its fields then open in Properties.
 */
export function TemplatesView() {
	const { t, locale } = useI18n();
	const editor = useEditor();
	const frame = useEditor((e) => e.project.getCanvasSizeOrNull());
	const [query, setQuery] = useState("");
	const [group, setGroup] = useState<TemplateGroup | "all">("all");
	const shown = useMemo(
		() => BUILT_IN_TEMPLATES.filter((definition) => (group === "all" || definition.group === group) && matchesTemplate(definition, query.trim())),
		[group, query],
	);
	const tall = !!frame && frame.height > frame.width;

	return (
		<PanelView title={t("assets.templates")}>
			<div className="flex flex-wrap items-center gap-1.5 pb-3">
				<Input
					type="search"
					size="sm"
					placeholder={t("template.search")}
					aria-label={t("template.search")}
					value={query}
					onChange={(event) => setQuery(event.target.value)}
					showClearIcon
					onClear={() => setQuery("")}
					className="w-full"
					containerClassName="min-w-32 flex-1"
				/>
				<ToggleGroup
					type="single"
					size="sm"
					value={group}
					// Choosing the one that is on again keeps it (one is always chosen).
					onValueChange={(value) => {
						const chosen = GROUPS.find((candidate) => candidate.group === value);
						if (chosen) setGroup(chosen.group);
					}}
					aria-label={t("template.groups")}
					className="max-w-full flex-wrap justify-start gap-0.5"
				>
					{GROUPS.map(({ group: value, label }) => (
						<ToggleGroupItem key={value} value={value} className="h-7 px-2 text-xs">{t(label)}</ToggleGroupItem>
					))}
				</ToggleGroup>
			</div>
			{shown.length === 0 ? (
				<p role="status" className="text-muted-foreground py-6 text-center text-sm text-balance">{t("template.none")}</p>
			) : (
				<div className="grid gap-2" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${tall ? 84 : 120}px, 1fr))` }} data-template-cards>
					{shown.map((definition) => {
						const name = definition.name[locale];
						const add = (startTime = editor.playback.getCurrentTime()) => placeTemplate({ editor, id: definition.id, locale, startTime });
						return (
							<div
								key={definition.id}
								title={definition.about[locale]}
								data-template-card={definition.id}
								onDoubleClick={(event: MouseEvent) => {
									// Two quick clicks on the + are two clicks on the +.
									if (!(event.target as Element).closest("button")) void add();
								}}
							>
								<DraggableItem
									name={name}
									preview={
										<img src={templateStill(definition.id, tall)} alt="" loading="lazy" decoding="async" draggable={false} className="size-full object-cover" />
									}
									dragData={{ type: "template", id: definition.id, name, duration: definition.duration }}
									onDragStart={() => { if (frame) prepareTemplate({ id: definition.id, frame, locale }); }}
									addLabel={t("template.add", { name })}
									aspectRatio={tall ? 9 / 16 : 16 / 9}
									onAddToTimeline={({ currentTime }) => add(currentTime)}
									containerClassName="w-full"
								/>
							</div>
						);
					})}
				</div>
			)}
		</PanelView>
	);
}
