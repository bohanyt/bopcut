"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { Cancel01Icon, PlayIcon, StopIcon, Undo02Icon } from "@hugeicons/core-free-icons";
import type { Command } from "@/commands/base-command";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { useEditor } from "@/editor/use-editor";
import { useIsMobile } from "@/hooks/use-mobile";
import { useI18n } from "@/i18n/provider";
import type { StaticMessageKey } from "@/i18n/translate";
import { openVersions } from "@/project/versions-dialog-state";
import { mediaTimeFromSeconds, mediaTimeToSeconds } from "@/wasm";
import { changedClips, dismissAppliedDraft, keepSessionOf, placesOn, useAppliedDraft, type AppliedDraft, type ChangedClip, type ChangeRow, type Place } from "../applied-draft";
import { playChanges, playStretches } from "../play-changes";
import { dismissWhileAway, useWhileAway, type WhileAway } from "../while-away";
import { effectChangeText, effectSettingName } from "./effect-change-text";
import { maskChangeText, maskSettingName } from "./mask-change-text";
import { keyframesShown, readableRows, settingChangeText, settingName } from "./setting-change-text";

type Translate = ReturnType<typeof useI18n>["t"];
/** What the lists and Play changes need of a draft, or of several. */
type Changes = Pick<AppliedDraft, "before" | "after" | "mediaName">;

const draftTitle = ({ t, draft }: { t: Translate; draft: AppliedDraft }) => draft.applied === 1 ? t("draftCard.title.one") : t("draftCard.title", { count: draft.applied });
const awayTitle = ({ t, away }: { t: Translate; away: WhileAway }) => away.count === "1" ? t("draftCard.away.one") : t("draftCard.away", { count: away.count });

/** Rows that say nothing a person reads: the track's id beside its name, the scene a grouped clip moved to. */
const HIDDEN_FIELDS = new Set(["trackId", "sceneId"]);
const TIME_FIELDS = new Set(["startTime", "duration", "trimStart", "trimEnd"]);
const FIELD_NAMES: Record<string, StaticMessageKey> = {
	startTime: "draftCard.field.start",
	duration: "draftCard.field.length",
	trimStart: "draftCard.field.trimStart",
	trimEnd: "draftCard.field.trimEnd",
	track: "draftCard.field.track",
	name: "draftCard.field.name",
	caption: "draftCard.field.caption",
	attachedTo: "draftCard.field.attachedTo",
};
/** Rows shown per clip; the rest is counted. */
const ROWS_SHOWN = 6;

const round = (value: number) => Math.round(value * 100) / 100;

/** A value as the list shows it: seconds for timing, a short text, or a dash for none. */
export function shownValue(field: string, value: unknown): string {
	if (value === null || value === undefined) return "—";
	if (typeof value === "number") return TIME_FIELDS.has(field) ? `${round(value)} s` : String(round(value));
	if (typeof value === "string") return value.length > 32 ? `“${value.slice(0, 31)}…”` : `“${value}”`;
	if (typeof value === "boolean") return String(value);
	return "…";
}

/** One change in words: the setting as its panel calls it, and its value as the field there shows it. */
export function changeText(row: ChangeRow, element: ChangedClip["element"], t: Translate, names: ReadonlyMap<string, string>): string {
	const { field, from, to } = row;
	const key = FIELD_NAMES[field];
	if (!key && field.startsWith("keyframes.")) {
		const path = field.slice("keyframes.".length);
		const name = effectSettingName(path, t) ?? maskSettingName(path, t) ?? (element && settingName(path, element, t)) ?? path;
		return `${t("draftCard.field.keyframes", { name })}: ${keyframesShown(from, to, t)}`;
	}
	const text = key ? null : effectChangeText(row, t, names) ?? maskChangeText(row, t) ?? (element && settingChangeText(row, element, t, names));
	if (text) return text;
	const [was, is] = [shownValue(field, from), shownValue(field, to)];
	// Something with no short way to say it, such as a caption's word times.
	return `${key ? t(key) : field}: ${was === "…" && is === "…" ? t("draftCard.changed") : `${was} → ${is}`}`;
}

const KIND_NAMES: Record<ChangedClip["kind"], StaticMessageKey> = { add: "draftCard.added", delete: "draftCard.deleted", set: "draftCard.changed" };

/**
 * The last agent draft applied, docked above the timeline until it is dismissed or the next draft
 * comes: how many changes, Play changes, What changed and Undo. It is announced without taking focus,
 * and never moves the playhead unless asked. On a phone it is one line that opens a sheet.
 */
export function AppliedDraftCard() {
	const { t } = useI18n();
	const draft = useAppliedDraft((state) => state.draft);
	const projectId = useEditor((e) => e.project.getActiveOrNull()?.metadata.id ?? null);
	const step = useEditor(useCallback((e) => (draft ? e.command.stepState(draft.command) : "gone"), [draft]));
	// Undone for good (a new edit cleared Redo), or another project open: the card has nothing left to say.
	const stale = !!draft && (step === "gone" || draft.projectId !== projectId);
	useEffect(() => {
		if (stale && draft) dismissAppliedDraft(draft.id);
	}, [stale, draft]);
	// The AI indicator's list is of the open project's drafts.
	useEffect(() => {
		if (projectId) keepSessionOf(projectId);
	}, [projectId]);
	const shown = !!draft && !stale && step !== "undone";
	// What was changed while the project was closed, as long as no later draft has something to say.
	const away = useWhileAway((state) => state.away), isAway = !shown && !!away && away.projectId === projectId;
	useEffect(() => {
		if (away && projectId && away.projectId !== projectId) dismissWhileAway();
	}, [away, projectId]);
	return (
		<>
			{/* Always mounted: a live region that comes with its text is often not read out. */}
			<span role="status" aria-live="polite" className="sr-only" data-draft-card-status="">
				{shown ? draftTitle({ t, draft }) : isAway ? awayTitle({ t, away }) : ""}
			</span>
			{shown && <DraftCard key={draft.id} draft={draft} undoable={step === "last"} />}
			{isAway && <AwayCard away={away} />}
		</>
	);
}

function DraftCard({ draft, undoable }: { draft: AppliedDraft; undoable: boolean }) {
	const { t } = useI18n();
	const phone = useIsMobile();
	const [open, setOpen] = useState(false);
	const title = draftTitle({ t, draft });
	const notes = [
		draft.failed > 0 && t("draftCard.failed", { count: draft.failed }),
		draft.elsewhere !== null && t("draftCard.elsewhere", { scene: draft.elsewhere }),
	].filter(Boolean) as string[];

	if (phone) {
		return (
			<div className="flex shrink-0 items-center gap-1 border-b px-2 py-1 text-sm" data-draft-card="">
				<button type="button" className="min-w-0 flex-1 truncate py-1 text-left" onClick={() => setOpen(true)} data-draft-card-open="">
					{title}
				</button>
				<DismissButton onDismiss={() => dismissAppliedDraft(draft.id)} />
				<Sheet modal={false} open={open} onOpenChange={setOpen}>
					<SheetContent side="bottom" className="flex max-h-[70dvh] flex-col gap-3 p-4" onOpenAutoFocus={(event) => event.preventDefault()}>
						<SheetTitle>{title}</SheetTitle>
						{draft.label && <p className="text-muted-foreground truncate text-xs">{draft.label}</p>}
						{notes.length > 0 && <p className="text-muted-foreground text-xs">{notes.join(" · ")}</p>}
						<div className="flex flex-wrap gap-2">
							<PlayButton draft={draft} />
							<UndoButton draft={draft} undoable={undoable} onUndone={() => setOpen(false)} />
							{!undoable && <VersionsButton onOpen={() => setOpen(false)} />}
						</div>
						<div className="min-h-0 flex-1 overflow-y-auto">
							<ChangeList draft={draft} />
						</div>
					</SheetContent>
				</Sheet>
			</div>
		);
	}

	return (
		<div className="bg-muted/40 flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-1.5 text-sm" data-draft-card="">
			<span className="font-medium">{title}</span>
			{draft.label && <span className="text-muted-foreground min-w-0 max-w-64 truncate text-xs" title={draft.label} data-draft-card-label="">{draft.label}</span>}
			{notes.length > 0 && <span className="text-muted-foreground text-xs">{notes.join(" · ")}</span>}
			<div className="ml-auto flex items-center gap-1.5">
				<PlayButton draft={draft} />
				<ChangesButton draft={draft} />
				<UndoButton draft={draft} undoable={undoable} />
				<DismissButton onDismiss={() => dismissAppliedDraft(draft.id)} />
			</div>
			{!undoable && (
				<div className="flex basis-full flex-wrap items-center gap-x-2 text-xs">
					<span className="text-muted-foreground" data-draft-card-why="">{t("draftCard.undoLater")}</span>
					<VersionsButton />
				</div>
			)}
		</div>
	);
}

/** One line about the drafts applied while the project was closed. */
function AwayCard({ away }: { away: WhileAway }) {
	const { t } = useI18n();
	const phone = useIsMobile();
	const [open, setOpen] = useState(false);
	const title = awayTitle({ t, away });
	if (phone) {
		return (
			<div className="flex shrink-0 items-center gap-1 border-b px-2 py-1 text-sm" data-away-card="">
				<button type="button" className="min-w-0 flex-1 py-1 text-left" onClick={() => setOpen(true)} data-away-card-open="">{title}</button>
				<DismissButton onDismiss={dismissWhileAway} />
				<Sheet modal={false} open={open} onOpenChange={setOpen}>
					<SheetContent side="bottom" className="flex max-h-[70dvh] flex-col gap-3 p-4" onOpenAutoFocus={(event) => event.preventDefault()}>
						<SheetTitle>{title}</SheetTitle>
						<div className="flex flex-wrap gap-2">
							<PlayButton draft={away} />
							<VersionsButton onOpen={() => setOpen(false)} />
						</div>
						<div className="min-h-0 flex-1 overflow-y-auto">
							<ChangeList draft={away} />
						</div>
					</SheetContent>
				</Sheet>
			</div>
		);
	}
	return (
		<div className="bg-muted/40 flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-1.5 text-sm" data-away-card="">
			<span className="font-medium">{title}</span>
			<div className="ml-auto flex items-center gap-1.5">
				<PlayButton draft={away} />
				<ChangesButton draft={away} />
				<VersionsButton variant="outline" />
				<DismissButton onDismiss={dismissWhileAway} />
			</div>
		</div>
	);
}

function ChangesButton({ draft }: { draft: Changes }) {
	const { t } = useI18n();
	return (
		<Popover>
			<PopoverTrigger asChild>
				<Button variant="ghost" size="sm" className="h-7" data-draft-card-changes="">{t("draftCard.whatChanged")}</Button>
			</PopoverTrigger>
			<PopoverContent align="end" className="max-h-96 w-96 overflow-y-auto p-0">
				<ChangeList draft={draft} />
			</PopoverContent>
		</Popover>
	);
}

export function DismissButton({ onDismiss }: { onDismiss: () => void }) {
	const { t } = useI18n();
	return (
		<Button variant="ghost" size="icon" className="size-7" aria-label={t("draftCard.dismiss")} title={t("draftCard.dismiss")} onClick={onDismiss} data-draft-card-dismiss="">
			<HugeiconsIcon icon={Cancel01Icon} />
		</Button>
	);
}

function UndoButton({ draft, undoable, onUndone }: { draft: AppliedDraft; undoable: boolean; onUndone?: () => void }) {
	const { t } = useI18n();
	return (
		<UndoStepButton
			command={draft.command}
			why={undoable ? undefined : t("draftCard.undoLater")}
			onUndone={() => {
				dismissAppliedDraft(draft.id);
				onUndone?.();
			}}
		/>
	);
}

/** Undoes `command` while it is the last step; else it is off, and `why` says so. */
export function UndoStepButton({ command, why, onUndone }: { command: Command; why: string | undefined; onUndone: () => void }) {
	const editor = useEditor();
	const { t } = useI18n();
	return (
		<Button
			variant="outline"
			size="sm"
			className="h-7"
			disabled={why !== undefined}
			title={why}
			onClick={() => {
				if (editor.command.undoIfLast(command)) onUndone();
			}}
			data-draft-card-undo=""
		>
			<HugeiconsIcon icon={Undo02Icon} />
			{t("draftCard.undo")}
		</Button>
	);
}

/** Where the timeline from before the draft still is, once the draft is no longer the last step. */
function VersionsButton({ onOpen, variant = onOpen ? "outline" : "link" }: { onOpen?: () => void; variant?: "outline" | "link" }) {
	const { t } = useI18n();
	return (
		<Button
			variant={variant}
			size="sm"
			className={variant === "outline" ? "h-7" : "h-auto p-0 text-xs"}
			// On a phone its sheet closes, so the focus goes to the project menu afterwards.
			onClick={(event) => { openVersions(onOpen ? null : event.currentTarget); onOpen?.(); }}
			data-draft-card-versions=""
		>
			{t("versions.open")}
		</Button>
	);
}

function PlayButton({ draft }: { draft: Changes }) {
	const editor = useEditor();
	const { t } = useI18n();
	return (
		<PlayPlacesButton
			label={t("draftCard.play")}
			places={() => {
				const sceneId = editor.scenes.getActiveSceneOrNull()?.id;
				return sceneId ? placesOn({ sceneId, scenes: editor.scenes.getScenes(), before: draft.before, mediaName: draft.mediaName, clips: changedClips(draft) }).values() : [];
			}}
		/>
	);
}

/** Plays places of the timeline one after another, each from a little before it. */
export function PlayPlacesButton({ label, places }: { label: string; places: () => Iterable<Place> }) {
	const editor = useEditor();
	const { t } = useI18n();
	const stopRef = useRef<(() => void) | null>(null);
	const [playing, setPlaying] = useState(false);
	const [nothing, setNothing] = useState(false);
	// Leaving the card (dismissed, undone, or the next draft) ends a run that is still playing, playback too.
	useEffect(() => () => {
		const stop = stopRef.current;
		if (!stop) return;
		stop();
		editor.playback.pause();
	}, [editor]);
	const start = () => {
		const stretches = playStretches(places(), mediaTimeToSeconds({ time: editor.timeline.getTotalDuration() }));
		if (!stretches.length) {
			setNothing(true);
			return;
		}
		setPlaying(true);
		stopRef.current = playChanges(editor, stretches, () => {
			stopRef.current = null;
			setPlaying(false);
		});
	};
	return (
		<Button
			variant="outline"
			size="sm"
			className="h-7"
			title={nothing ? t("draftCard.nothingToPlay") : undefined}
			onClick={() => {
				if (playing) {
					stopRef.current?.();
					editor.playback.pause();
				} else start();
			}}
			data-draft-card-play=""
		>
			<HugeiconsIcon icon={playing ? StopIcon : PlayIcon} />
			{playing ? t("draftCard.stop") : label}
			{nothing && <span className="sr-only" role="status">{t("draftCard.nothingToPlay")}</span>}
		</Button>
	);
}

/** What the draft changed, clip by clip; choosing one selects it and moves the playhead to it (then `onChoose`). */
export function ChangeList({ draft, onChoose }: { draft: Changes; onChoose?: () => void }) {
	const editor = useEditor();
	const { t } = useI18n();
	const clips = useMemo(() => changedClips(draft), [draft]);
	if (!clips.length) return <p className="text-muted-foreground p-3 text-sm">{t("draftCard.noChanges")}</p>;
	const choose = (clip: ChangedClip) => {
		const scene = editor.scenes.getActiveSceneOrNull();
		if (!scene) return;
		const place = placesOn({ sceneId: scene.id, scenes: editor.scenes.getScenes(), before: draft.before, mediaName: draft.mediaName, clips: [clip] }).get(clip.key);
		const track = [...scene.tracks.overlay, scene.tracks.main, ...scene.tracks.audio].find((candidate) => candidate.elements.some(({ id }) => id === clip.elementId));
		const selected = !!track && clip.kind !== "delete";
		if (selected) editor.selection.setSelectedElements({ elements: [{ trackId: track.id, elementId: clip.elementId }] });
		if (place) {
			editor.playback.seek({ time: mediaTimeFromSeconds({ seconds: place.start }) });
			editor.playback.revealPlayhead();
		}
		// Nothing to show on this timeline (a change in another Mix): whoever listed it stays open.
		if (selected || place) onChoose?.();
	};
	return (
		<ul className="flex flex-col divide-y" aria-label={t("draftCard.whatChanged")} data-draft-card-list="">
			{clips.map((clip) => (
				<li key={clip.key}>
					<button type="button" className="hover:bg-accent focus-visible:bg-accent flex w-full flex-col gap-0.5 px-3 py-2 text-left text-sm outline-none" onClick={() => choose(clip)}>
						<span className="flex items-baseline gap-2">
							<span className="min-w-0 flex-1 truncate font-medium">{clip.name}</span>
							<span className="text-muted-foreground shrink-0 text-xs">{clip.track} · {t(KIND_NAMES[clip.kind])}</span>
						</span>
						{clip.kind === "set" && <Rows clip={clip} names={draft.mediaName} t={t} />}
					</button>
				</li>
			))}
		</ul>
	);
}

function Rows({ clip: { rows, element }, names, t }: { clip: ChangedClip; names: ReadonlyMap<string, string>; t: Translate }): ReactNode {
	const shown = readableRows(rows.filter(({ field }) => !HIDDEN_FIELDS.has(field)), element);
	return (
		<span className="text-muted-foreground flex flex-col text-xs">
			{shown.slice(0, ROWS_SHOWN).map((row) => (
				<span key={row.field} className="truncate">
					{changeText(row, element, t, names)}
				</span>
			))}
			{shown.length > ROWS_SHOWN && <span>{t("draftCard.more", { count: shown.length - ROWS_SHOWN })}</span>}
		</span>
	);
}
