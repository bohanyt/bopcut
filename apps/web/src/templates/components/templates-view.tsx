"use client";

import { type MouseEvent, type ReactNode, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { DraggableItem } from "@/components/editor/panels/assets/draggable-item";
import { PanelView } from "@/components/editor/panels/assets/views/base-panel";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { StaticMessageKey } from "@/i18n/translate";
import { BUILT_IN_TEMPLATES } from "../built-in";
import type { TemplateDefinition, TemplateGroup } from "../definition";
import { loadOwnTemplates, useOwnTemplates } from "../own";
import type { TemplateHead } from "../own-types";
import { placeTemplate, prepareTemplate } from "../place";
import { OwnTemplateMenu, OwnTemplatePicture } from "./own-template-card";

const GROUPS = [
	{ group: "all", label: "common.all" },
	{ group: "names", label: "template.names" },
	{ group: "titles", label: "template.titles" },
	{ group: "cards", label: "template.cards" },
	{ group: "mine", label: "template.mine" },
] as const satisfies readonly { group: TemplateGroup | "all" | "mine"; label: StaticMessageKey }[];
type Shown = (typeof GROUPS)[number]["group"];

const hasWords = (texts: readonly string[], query: string) => {
	const text = texts.join(" ").toLowerCase();
	return query.toLowerCase().split(/\s+/).every((word) => text.includes(word));
};

/** Whether each word of `query` is in its name, what it is for or its fields, in either language. */
export const matchesTemplate = (definition: TemplateDefinition, query: string): boolean =>
	hasWords([definition.name, definition.about, ...definition.fields.map(({ name }) => name)].flatMap((words) => Object.values(words)), query);
const matchesOwn = ({ name, about = "", fields }: TemplateHead, query: string): boolean => hasWords([name, about, ...fields.map((field) => field.name)], query);

/** A picture of the middle of the design, in a frame as wide or as tall as the Mix. */
export const templateStill = (id: string, tall: boolean) => `/templates/${id}-${tall ? "tall" : "wide"}.webp`;

/** What a card needs, of a design bopcut comes with or of one of the person's own. */
type Card = { id: string; name: string; about?: string; duration: number; picture: ReactNode; menu?: ReactNode };

/**
 * The Templates tab: designs to fill in, the person's own first. `+`, Enter on it or a double-click puts one at the playhead on a layer
 * above the video; a drag puts it where it is dropped. Its fields then open in Properties.
 */
export function TemplatesView() {
	const { t, locale } = useI18n();
	const editor = useEditor();
	const frame = useEditor((e) => e.project.getCanvasSizeOrNull());
	const [query, setQuery] = useState("");
	const [group, setGroup] = useState<Shown>("all");
	const { templates: own, problems, failed } = useOwnTemplates();
	// Read each time the tab opens: a file can have been put in the folder, or an agent can have saved one.
	useEffect(() => { void loadOwnTemplates(); }, []);
	const tall = !!frame && frame.height > frame.width;
	const shown = useMemo((): Card[] => [
		...(own ?? []).filter((head) => (group === "all" || group === "mine" || head.group === group) && matchesOwn(head, query.trim())).map((head): Card => ({
			id: head.id, name: head.name, about: head.about, duration: head.duration, picture: <OwnTemplatePicture head={head} />, menu: <OwnTemplateMenu head={head} />,
		})),
		...BUILT_IN_TEMPLATES.filter((definition) => (group === "all" || definition.group === group) && matchesTemplate(definition, query.trim())).map((definition): Card => ({
			id: definition.id, name: definition.name[locale], about: definition.about[locale], duration: definition.duration,
			picture: <img src={templateStill(definition.id, tall)} alt="" loading="lazy" decoding="async" draggable={false} className="size-full object-cover" />,
		})),
	], [group, query, own, locale, tall]);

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
			{(group === "all" || group === "mine") && failed && !own && <p role="status" className="text-muted-foreground pb-2 text-xs">{t("template.loadFailed")}</p>}
			{group === "mine" && problems.map(({ file, problem }) => <p key={file} className="text-muted-foreground pb-2 text-xs break-words">{t("template.badFile", { file, reason: problem })}</p>)}
			{shown.length === 0 ? (
				<p role="status" className="text-muted-foreground py-6 text-center text-sm text-balance">{t(group === "mine" && own?.length === 0 ? "template.mineEmpty" : "template.none")}</p>
			) : (
				<div className="grid gap-2" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${tall ? 84 : 120}px, 1fr))` }} data-template-cards>
					{shown.map(({ id, name, about, duration, picture, menu }) => {
						const add = (startTime = editor.playback.getCurrentTime()) => placeTemplate({ editor, id, locale, startTime }).catch((error: unknown) => {
							console.error("Could not add the template:", error);
							toast.error(t("template.loadFailed"));
							return false;
						});
						return (
							<div
								key={id}
								title={about}
								data-template-card={id}
								className="group/template relative"
								onDoubleClick={(event: MouseEvent) => {
									// Two quick clicks on the + are two clicks on the +.
									if (!(event.target as Element).closest("button")) void add();
								}}
							>
								<DraggableItem
									name={name}
									preview={picture}
									dragData={{ type: "template", id, name, duration }}
									onDragStart={() => { if (frame) prepareTemplate({ id, frame, locale }); }}
									addLabel={t("template.add", { name })}
									aspectRatio={tall ? 9 / 16 : 16 / 9}
									onAddToTimeline={({ currentTime }) => add(currentTime)}
									containerClassName="w-full"
								/>
								{menu}
							</div>
						);
					})}
				</div>
			)}
		</PanelView>
	);
}
