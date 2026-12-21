"use client";

import { type MouseEvent, type ReactNode, useEffect, useMemo, useState } from "react";
import { UploadIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { toast } from "sonner";
import { DraggableItem } from "@/components/editor/panels/assets/draggable-item";
import { PanelView } from "@/components/editor/panels/assets/views/base-panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useEditor } from "@/editor/use-editor";
import { localizeErrorDetail } from "@/i18n/error-details";
import { useI18n } from "@/i18n/provider";
import type { StaticMessageKey } from "@/i18n/translate";
import { BUILT_IN_TEMPLATES } from "../built-in";
import type { Frame, TemplateDefinition, TemplateGroup } from "../definition";
import { loadOwnTemplates, useOwnTemplates } from "../own";
import type { TemplateHead } from "../own-types";
import { placeTemplate, prepareTemplate } from "../place";
import { OwnTemplateMenu, OwnTemplatePicture } from "./own-template-card";
import { besideButtons, type Playing, StripPicture, usePlayOnCard } from "./strip-picture";
import { useTemplateFiles } from "./template-files";

const GROUPS = [
	{ group: "all", label: "common.all" },
	{ group: "names", label: "template.names" },
	{ group: "titles", label: "template.titles" },
	{ group: "cards", label: "template.cards" },
	{ group: "mine", label: "template.mine" },
] as const satisfies readonly { group: TemplateGroup | "all" | "mine"; label: StaticMessageKey }[];
type Shown = (typeof GROUPS)[number]["group"];

const WIDE: Frame = { width: 16, height: 9 }, TALL: Frame = { width: 9, height: 16 };

const hasWords = (texts: readonly string[], query: string) => {
	const text = texts.join(" ").toLowerCase();
	return query.toLowerCase().split(/\s+/).every((word) => text.includes(word));
};

/** Whether each word of `query` is in its name, what it is for or its fields, in either language. */
export const matchesTemplate = (definition: TemplateDefinition, query: string): boolean =>
	hasWords([definition.name, definition.about, ...definition.fields.map(({ name }) => name)].flatMap((words) => Object.values(words)), query);
const matchesOwn = ({ name, pack = "", about = "", fields }: TemplateHead, query: string): boolean => hasWords([name, pack, about, ...fields.map((field) => field.name)], query);

/** The moments of a design bopcut comes with, in a frame as wide or as tall as the Mix. */
export const templateStrip = (id: string, tall: boolean) => `/templates/${id}-${tall ? "tall" : "wide"}.webp`;

/** What a card needs, of a design bopcut comes with or of one of the person's own. */
type Card = { id: string; name: string; pack?: string; about?: string; duration: number; picture: (playing: Playing, onEnd: () => void) => ReactNode; menu?: ReactNode };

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
	const files = useTemplateFiles(() => {
		setQuery("");
		setGroup("mine");
	});
	// Read each time the tab opens: a file can have been put in the folder, or an agent can have saved one.
	useEffect(() => { void loadOwnTemplates(); }, []);
	const noneMine = group === "mine" && !!own && own.every(({ pack }) => pack);
	const tall = !!frame && frame.height > frame.width;
	const shown = useMemo((): Card[] => [
		...(own ?? []).filter((head) => (group === "all" || (group === "mine" ? !head.pack : head.group === group)) && matchesOwn(head, query.trim())).map((head): Card => ({
			id: head.id, name: head.name, pack: head.pack, about: head.about, duration: head.duration, picture: (playing, onEnd) => <OwnTemplatePicture head={head} playing={playing} onEnd={onEnd} />, menu: !head.pack && <OwnTemplateMenu head={head} />,
		})),
		...BUILT_IN_TEMPLATES.filter((definition) => (group === "all" || definition.group === group) && matchesTemplate(definition, query.trim())).map((definition): Card => ({
			id: definition.id, name: definition.name[locale], about: definition.about[locale], duration: definition.duration,
			picture: (playing, onEnd) => <StripPicture src={templateStrip(definition.id, tall)} frame={tall ? TALL : WIDE} timing={definition} playing={playing} onEnd={onEnd} />,
		})),
	], [group, query, own, locale, tall]);

	return (
		<PanelView title={t("assets.templates")} {...files.dropProps}>
			{files.parts}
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
				<Button variant="outline" size="icon" className="size-8 shrink-0" aria-label={t("template.addFile")} title={t("template.addFile")} data-template-add-file onClick={files.pick}>
					<HugeiconsIcon icon={UploadIcon} className="size-4" />
				</Button>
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
			{group === "mine" && problems.map(({ file, problem }) => <p key={file} className="text-muted-foreground pb-2 text-xs break-words">{t("template.badFile", { file, reason: localizeErrorDetail(problem, t) })}</p>)}
			{shown.length === 0 ? (
				<div className="flex flex-col items-center gap-3 py-6">
					<p role="status" className="text-muted-foreground text-center text-sm text-balance">{t(noneMine ? "template.mineEmpty" : "template.none")}</p>
					{noneMine && <Button variant="outline" size="sm" onClick={files.pick}>{t("template.addFile")}</Button>}
				</div>
			) : (
				<div className="grid gap-2" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${tall ? 84 : 120}px, 1fr))` }} data-template-cards>
					{shown.map((card) => <TemplateCard key={card.id} card={card} frame={frame} tall={tall} />)}
				</div>
			)}
		</PanelView>
	);
}

/** One design: it plays while it is pointed at, and is added by its +, a double-click or a drag. */
function TemplateCard({ card: { id, name, pack, about, duration, picture, menu }, frame, tall }: { card: Card; frame: Frame | null; tall: boolean }) {
	const { t, locale } = useI18n();
	const editor = useEditor();
	const { playing, stop, handlers } = usePlayOnCard();
	const add = (startTime = editor.playback.getCurrentTime()) => placeTemplate({ editor, id, locale, startTime }).catch((error: unknown) => {
		console.error("Could not add the template:", error);
		toast.error(t("template.loadFailed"));
		return false;
	});
	return (
		<div
			title={about}
			data-template-card={id}
			className="group/template relative"
			onDoubleClick={(event: MouseEvent) => {
				// Two quick clicks on the + are two clicks on the +.
				if (besideButtons(event)) void add();
			}}
			{...handlers}
		>
			<DraggableItem
				name={name}
				preview={picture(playing, stop)}
				dragData={{ type: "template", id, name, duration }}
				onDragStart={() => { if (frame) prepareTemplate({ id, frame, locale }); }}
				addLabel={t("template.add", { name })}
				aspectRatio={tall ? 9 / 16 : 16 / 9}
				onAddToTimeline={({ currentTime }) => add(currentTime)}
				containerClassName="w-full"
				// The whole card does, its name and pack too.
				addOnDoubleClick={false}
			/>
			{pack && <p className="text-muted-foreground truncate text-[11px]" title={t("template.fromPack", { pack })}>{pack}</p>}
			{menu}
		</div>
	);
}
