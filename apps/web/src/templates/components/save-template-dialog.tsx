"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { clipLabel } from "@/attach/targets";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { EditorCore } from "@/core";
import { useEditor } from "@/editor/use-editor";
import { localizeErrorDetail } from "@/i18n/error-details";
import { useI18n } from "@/i18n/provider";
import type { createTranslator, StaticMessageKey } from "@/i18n/translate";
import { AssetPicture } from "@/media/components/asset-field";
import { pictureOf } from "@/media/components/picture-field";
import type { MediaAsset } from "@/media/types";
import { lockedRefs } from "@/timeline/lock";
import { toastLockedClips } from "@/timeline/locked-toast";
import { getTextMeasurementContext, measureTextElement } from "@/text/measure-element";
import type { ElementRef, TextElement } from "@/timeline";
import type { Frame } from "../definition";
import { fieldKindOf } from "../fields";
import { FILE_GROUPS, type FileGroup, TEMPLATE_LIMITS } from "../file";
import { loadOwnTemplates, saveOwn, useOwnTemplates } from "../own";
import { PICTURE_LIMITS } from "../picture-data";
import { PictureUnreadable, readPictures } from "../picture-reading";
import { type FieldChoice, otherProperties, pictureBoxes, type SavedPictures, type SaveProblem, saveProblem, toTemplateFile } from "../save";
import { freeName, isCopyOf, namedLike, type SaveDraft, saveDraft, savedTemplate } from "../save-draft";
import { findTextRoom } from "../text-room";
import { clipList, withClipParams } from "../tracks";
import { useSaveTemplateRequest } from "./save-template-host";
import { TimingPreview } from "./timing-preview";

type Translate = ReturnType<typeof createTranslator>;

export function saveProblemText(t: Translate, { why, name = "" }: SaveProblem): string {
	switch (why) {
		case "missing": return t("template.hasMissing", { name });
		case "pictures": return t("template.tooManyPictures", { count: PICTURE_LIMITS.count });
		case "compound": return t("template.hasCompound", { name });
		case "lut": return t("template.hasLut", { name });
		case "transition": return t("template.hasTransition", { name });
		case "empty": return t("template.isEmpty");
		case "long": return t("template.tooLong", { seconds: TEMPLATE_LIMITS.seconds });
		case "many": case "keys": return t("template.tooMuch", { clips: TEMPLATE_LIMITS.clips, keyframes: TEMPLATE_LIMITS.keyframes });
		default: return t("template.hasMedia", { name });
	}
}

/** Opens the dialog for these clips, or says what keeps them from being a template. */
export async function requestSaveTemplate({ editor, clips, t }: { editor: EditorCore; clips: ElementRef[]; t: Translate }): Promise<void> {
	const locked = lockedRefs(editor.scenes.getActiveScene().tracks, clips);
	if (locked.length) {
		toastLockedClips(locked.length);
		return;
	}
	// Which names are taken, and what the clip came from.
	await loadOwnTemplates();
	try {
		const draft = saveDraft(editor, clips, useOwnTemplates.getState().templates ?? []);
		const problem = saveProblem(draft.content, editor.media.getAssets());
		const projectId = editor.project.getActiveOrNull()?.metadata.id;
		if (problem?.why === "missing" && projectId && !editor.media.isProjectMediaLoaded({ projectId })) toast.info(t("template.mediaLoading"));
		else if (problem) toast.error(saveProblemText(t, problem));
		else useSaveTemplateRequest.setState({ draft });
	} catch (error) {
		toast.error(error instanceof Error ? localizeErrorDetail(error.message, t) : t("timeline.createCompoundFailed"));
	}
}

const GROUP_LABELS: Record<FileGroup, StaticMessageKey> = { names: "template.names", titles: "template.titles", cards: "template.cards", other: "template.other" };

type Row = FieldChoice & { name: string; /** The property it sets, when it is not a text or a color that was found. */ label?: string };

function fieldName(t: Translate, { as, number }: FieldChoice): string {
	switch (as) {
		case "title": return t("template.fieldTitle");
		case "subtitle": return t("template.fieldSubtitle");
		case "picture": return number === 1 ? t("template.picture") : t("template.fieldPicture", { number });
		case "color": return t("template.color", { number });
		default: return t("template.fieldText", { number });
	}
}
const rowOf = (t: Translate, choice: FieldChoice): Row => ({ ...choice, name: choice.name ?? fieldName(t, choice) });

const secondsOf = (text: string) => (text.trim() === "" ? Number.NaN : Number(text));

type Filled = { draft: SaveDraft; name: string; group: FileGroup; rows: readonly Row[]; timing: { in: number; out: number }; pictures: SavedPictures };

/** How wide a text is drawn halfway through, before its scale; null when it cannot be measured here. */
function drawnWidth(element: TextElement, { height }: Frame): number | null {
	try {
		return measureTextElement({ element, canvasHeight: height, localTime: element.duration / 2, ctx: getTextMeasurementContext() }).visualRect.width;
	} catch {
		return null;
	}
}

/** The file as it is filled in, with room for other words in its texts and a box around its pictures. Throws with the reason when it cannot be one. */
function fileFrom({ draft: { content, clip, frame }, name, group, rows, timing, pictures }: Filled, id = "new") {
	const ticked = rows.filter(({ on }) => on).map(({ id: field, name: called, set, fits }) => ({ id: field, name: called.trim(), set, ...(fits && { fits }) }));
	const { room: forText, fields } = findTextRoom({ content, fields: ticked, frame, widthOf: (element) => drawnWidth(element, frame) });
	const room = { ...forText, ...pictureBoxes(content.tracks, pictures) };
	return { file: toTemplateFile({ content: { ...content, tracks: withClipParams(content.tracks, room) }, clip, id, name: name.trim(), group, fields, timing, frame, pictures }), room, fields };
}

/** Saves it as it is filled in, and makes the clips on the timeline a copy of it. */
export async function saveFromDraft({ editor, replace, strip, ...filled }: Filled & {
	editor: EditorCore;
	/** The id of the one it takes the place of. */
	replace?: string;
	strip: (file: ReturnType<typeof toTemplateFile>) => Promise<string | undefined>;
}): Promise<void> {
	const { draft, timing } = filled;
	const { file: { id, ...file }, room, fields } = fileFrom(filled, replace);
	// Without the pictures on its card it is still a template.
	const drawn = await strip({ id, ...file }).catch((error: unknown) => {
		console.warn("Could not draw the template's pictures:", error);
		return undefined;
	});
	const head = await saveOwn({ ...file, ...(replace && { id }), ...(drawn && { strip: drawn }) }, replace !== undefined);
	if (!draft.whole) return;
	try {
		editor.timeline.saveTemplate({ clips: draft.clips, room, template: savedTemplate({ head, fields, timing, frame: draft.frame }) });
	} catch (error) {
		// The clips went away while it was saved. The template is there all the same.
		console.warn("Could not mark the clip as a copy of the template:", error);
	}
}

/** Name, kind and what can be changed each time. All of it is filled in already, so most people only press Save. */
export function SaveTemplateDialog({ draft, onClose }: { draft: SaveDraft; onClose: () => void }) {
	const { t } = useI18n();
	const editor = useEditor();
	const ids = useId();
	const own = useOwnTemplates((state) => state.templates) ?? [];
	const [name, setName] = useState(draft.name);
	const [group, setGroup] = useState<FileGroup>(draft.group);
	const [rows, setRows] = useState<Row[]>(() => draft.choices.map((choice) => rowOf(t, choice)));
	const [start, setStart] = useState(String(draft.timing.in));
	const [end, setEnd] = useState(String(draft.timing.out));
	const [saving, setSaving] = useState(false);
	const nameField = useRef<HTMLInputElement>(null);
	const open = useRef(true);
	// Read when they are first needed, and again after one could not be.
	const read = useRef<Promise<SavedPictures> | null>(null);
	const pictures = () => {
		const reading = read.current ??= readPictures({ tracks: draft.content.tracks, assets: editor.media.getAssets() });
		reading.catch(() => { read.current = null; });
		return reading;
	};
	useEffect(() => {
		open.current = true;
		nameField.current?.select();
		return () => { open.current = false; };
	}, []);

	const taken = namedLike(own, name);
	const again = !!taken && isCopyOf(draft, taken);
	const timing = { in: secondsOf(start), out: secondsOf(end) };
	const inRange = (value: number) => value >= 0 && value <= TEMPLATE_LIMITS.seconds;
	const on = rows.filter((row) => row.on);
	const ready = !!name.trim() && inRange(timing.in) && inRange(timing.out) && on.every((row) => row.name.trim()) && on.length <= TEMPLATE_LIMITS.fields;

	const change = (id: string, next: Partial<Row>) => setRows((list) => list.map((row) => (row.id === id ? { ...row, ...next } : row)));
	const save = async (replace: boolean) => {
		if (!ready || saving) return;
		setSaving(true);
		try {
			await saveFromDraft({
				editor, draft, name: replace ? name : freeName(own, name), group, rows, timing, pictures: await pictures(), replace: replace ? taken?.id : undefined,
				strip: async (file) => (await import("../strip")).drawStrip(file),
			});
			toast.success(t("template.saved"));
			if (open.current) onClose();
		} catch (error) {
			toast.error(t("template.saveFailed"), {
				description: error instanceof PictureUnreadable ? t("properties.fileUnreadable", { name: error.message }) : error instanceof Error ? localizeErrorDetail(error.message, t) : undefined,
			});
			if (open.current) setSaving(false);
		}
	};

	return (
		<Dialog open onOpenChange={(next) => { if (!next && !saving) onClose(); }}>
			<DialogContent className="max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-md" data-save-template>
				<DialogHeader>
					<DialogTitle>{t("template.saveTitle")}</DialogTitle>
					<DialogDescription>{t("template.saveHint")}</DialogDescription>
				</DialogHeader>
				{/* A form: Enter in a field saves. */}
				<form
					className="contents"
					onSubmit={(event) => {
						event.preventDefault();
						void save(again);
					}}
				>
					<DialogBody className="overflow-y-auto">
						<div className="flex flex-col gap-1.5">
							<Label htmlFor={`${ids}-name`}>{t("common.name")}</Label>
							<Input id={`${ids}-name`} ref={nameField} value={name} maxLength={TEMPLATE_LIMITS.name} autoFocus onChange={(event) => setName(event.target.value)} />
						</div>
						<div className="flex flex-col gap-1.5">
							<span id={`${ids}-group`} className="text-sm font-medium">{t("template.group")}</span>
							<ToggleGroup
								type="single"
								size="sm"
								value={group}
								onValueChange={(value) => {
									const chosen = FILE_GROUPS.find((candidate) => candidate === value);
									if (chosen) setGroup(chosen);
								}}
								aria-labelledby={`${ids}-group`}
								className="flex-wrap justify-start gap-0.5"
							>
								{FILE_GROUPS.map((value) => <ToggleGroupItem key={value} value={value} className="h-7 px-2 text-xs">{t(GROUP_LABELS[value])}</ToggleGroupItem>)}
							</ToggleGroup>
						</div>
						<fieldset className="flex min-w-0 flex-col gap-2">
							<legend className="pb-2 text-sm font-medium">{t("template.fields")}</legend>
							{rows.map((row) => <FieldRow key={row.id} row={row} onChange={(next) => change(row.id, next)} />)}
							{on.length > TEMPLATE_LIMITS.fields && <p role="status" className="text-destructive text-xs">{t("template.tooManyFields", { count: TEMPLATE_LIMITS.fields })}</p>}
							<MoreProperties draft={draft} rows={rows} onAdd={(row) => setRows((list) => [...list, row])} />
						</fieldset>
						<div className="flex flex-col gap-1.5">
							<div className="grid grid-cols-2 gap-3">
								{([["start", "template.start", start, setStart], ["end", "template.end", end, setEnd]] as const).map(([key, label, value, set]) => (
									<div key={key} className="flex flex-col gap-1.5">
										<Label htmlFor={`${ids}-${key}`}>{t(label)}</Label>
										<div className="flex items-center gap-2">
											<Input id={`${ids}-${key}`} type="number" inputMode="decimal" min={0} max={TEMPLATE_LIMITS.seconds} step="any" value={value} onChange={(event) => set(event.target.value)} />
											<span className="text-muted-foreground text-sm">s</span>
										</div>
									</div>
								))}
							</div>
							<p className="text-muted-foreground text-xs">{t("template.timingHint")}</p>
							<TimingPreview make={async () => fileFrom({ draft, name: "Preview", group, rows: [], timing, pictures: await pictures() }).file} start={timing.in} end={timing.out} disabled={!inRange(timing.in) || !inRange(timing.out) || saving} />
						</div>
					</DialogBody>
					<DialogFooter className="sm:flex-wrap">
						{taken && <p role="status" className="text-muted-foreground order-last text-sm sm:order-first sm:w-full">{t("template.exists", { name: taken.name })}</p>}
						<Button type="button" variant="outline" disabled={saving} onClick={onClose}>{t("common.cancel")}</Button>
						{taken ? (
							<>
								<Button type={again ? "button" : "submit"} variant={again ? "outline" : "default"} disabled={!ready || saving} onClick={again ? () => void save(false) : undefined}>{t("template.saveNew")}</Button>
								<Button type={again ? "submit" : "button"} variant={again ? "default" : "outline"} disabled={!ready || saving} onClick={again ? undefined : () => void save(true)}>{t("template.replace")}</Button>
							</>
						) : (
							<Button type="submit" disabled={!ready || saving}>{saving && <Spinner className="size-4" />}{t("common.save")}</Button>
						)}
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}

const PICTURES = { pictureOf };

/** What a field has now, as it is listed. */
function shownValue({ kind, value, label = "" }: Row, picture: MediaAsset | undefined): string {
	switch (kind) {
		case "text": return `“${String(value ?? "")}”`;
		case "color": return String(value ?? "");
		case "picture": return picture?.name ?? label;
		default: return label;
	}
}

/** One thing that can be changed: ticked or not, what it is now, and the name it gets. */
function FieldRow({ row, onChange }: { row: Row; onChange: (next: Partial<Row>) => void }) {
	const { t } = useI18n();
	const picture = useEditor((e) => (row.kind === "picture" ? e.media.getAssets().find(({ id }) => id === row.value) : undefined));
	const shown = shownValue(row, picture);
	const places = row.set.filter(({ as }) => !as).length;
	return (
		<div className="flex items-center gap-2" data-field-choice={row.id}>
			<Checkbox checked={row.on} onCheckedChange={(checked) => onChange({ on: checked === true })} aria-label={row.name || shown} />
			<div className="flex min-w-0 flex-1 items-center gap-1.5 text-sm" title={shown}>
				{picture && <AssetPicture asset={picture} kind={PICTURES} className="size-6 rounded-sm" />}
				{row.kind === "color" && <span aria-hidden className="size-4 shrink-0 rounded-full border" style={{ backgroundColor: String(row.value ?? "transparent") }} />}
				<span className="truncate">{shown}</span>
				{places > 1 && <span className="text-muted-foreground shrink-0 text-xs">{t("template.places", { count: places })}</span>}
			</div>
			<Input
				size="sm"
				value={row.name}
				maxLength={TEMPLATE_LIMITS.name}
				disabled={!row.on}
				aria-label={t("template.fieldName", { value: shown })}
				onChange={(event) => onChange({ name: event.target.value })}
				containerClassName="w-32 shrink-0"
			/>
		</div>
	);
}

/** Any other setting of a clip inside that has no keyframes, as a field. */
function MoreProperties({ draft, rows, onAdd }: { draft: SaveDraft; rows: readonly Row[]; onAdd: (row: Row) => void }) {
	const { t } = useI18n();
	const clips = useMemo(() => clipList(draft.content.tracks), [draft]);
	const [clipId, setClipId] = useState(clips[0]?.id ?? "");
	const [key, setKey] = useState("");
	const clip = clips.find(({ id }) => id === clipId);
	const offered = clip ? otherProperties(clip, rows) : [];
	const chosen = offered.find(({ param }) => param.key === key);
	const add = () => {
		const kind = chosen && fieldKindOf(chosen.param);
		if (!clip || !chosen || !kind) return;
		const label = `${clipLabel(clip)}: ${t(chosen.param.labelKey)}`;
		const used = new Set(rows.map(({ id }) => id));
		const stem = chosen.param.key.replace(/[^A-Za-z0-9]+/g, "-").toLowerCase();
		let id = stem;
		for (let next = 2; used.has(id); next++) id = `${stem}${next}`;
		onAdd({ id, kind, value: chosen.value, set: [{ element: clip.id, param: chosen.param.key }], on: true, as: "other", number: 1, name: t(chosen.param.labelKey), label });
		setKey("");
	};
	return (
		<Collapsible>
			<CollapsibleTrigger asChild>
				<Button type="button" variant="link" size="sm" className="self-start px-0 text-xs">{t("template.more")}</Button>
			</CollapsibleTrigger>
			<CollapsibleContent className="flex flex-wrap items-center gap-2 pt-1">
				<Select value={clipId} onValueChange={(next) => { setClipId(next); setKey(""); }}>
					<SelectTrigger className="min-w-0 flex-1" aria-label={t("template.part")}><SelectValue /></SelectTrigger>
					<SelectContent>
						{clips.map((element) => <SelectItem key={element.id} value={element.id}>{clipLabel(element)}</SelectItem>)}
					</SelectContent>
				</Select>
				<Select value={key} onValueChange={setKey}>
					<SelectTrigger className="min-w-0 flex-1" aria-label={t("template.property")}><SelectValue placeholder={t("template.property")} /></SelectTrigger>
					<SelectContent>
						{offered.map(({ param }) => <SelectItem key={param.key} value={param.key}>{t(param.labelKey)}</SelectItem>)}
					</SelectContent>
				</Select>
				<Button type="button" variant="outline" size="sm" disabled={!chosen} onClick={add}>{t("common.add")}</Button>
			</CollapsibleContent>
		</Collapsible>
	);
}
