"use client";

import { useCallback, useEffect, useState } from "react";
import { DismissButton, PlayPlacesButton, UndoStepButton } from "@/agent/components/applied-draft-card";
import { useAppliedDraft } from "@/agent/applied-draft";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { useEditor } from "@/editor/use-editor";
import { useIsMobile } from "@/hooks/use-mobile";
import { useI18n } from "@/i18n/provider";
import { mediaTimeFromSeconds } from "@/wasm";
import { type NewVoice, placesToCheck, useNewVoice, type VoiceRow } from "../new-voice";

/** Rows listed; the rest is counted. */
const ROWS_SHOWN = 20;
/** What a line quotes of a caption or a passage. */
const quoted = (text: string) => (text.length > 60 ? `“${text.slice(0, 59)}…”` : `“${text}”`);
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
const dismiss = () => useNewVoice.setState({ done: null });

type Translate = ReturnType<typeof useI18n>["t"];
function rowText(row: VoiceRow, t: Translate): string {
	if (row.kind !== "passage") return t(`newVoice.${row.kind}`, { name: row.name, speed: String(Math.round((row.speed ?? 1) * 100) / 100) });
	if (!row.now) return t("newVoice.notSaid", { was: quoted(row.was) });
	if (!row.was) return t("newVoice.newWords", { now: quoted(row.now) });
	return t("newVoice.saidDifferently", { was: quoted(row.was), now: quoted(row.now) });
}

/**
 * The voice the person just replaced, docked above the timeline while there is something to look at: how many places,
 * Play them, the list and Undo. It goes when it is dismissed, undone, or an agent's draft comes.
 */
export function NewVoiceCard() {
	const { t } = useI18n();
	const done = useNewVoice((state) => state.done);
	const projectId = useEditor((e) => e.project.getActiveOrNull()?.metadata.id ?? null);
	const step = useEditor(useCallback((e) => (done ? e.command.stepState(done.command) : "gone"), [done]));
	const draft = useAppliedDraft((state) => state.draft);
	const [draftBefore, setDraftBefore] = useState<{ done: NewVoice; draft: typeof draft } | null>(null);
	if (done && draftBefore?.done !== done) setDraftBefore({ done, draft });
	const stale = !!done && (step === "gone" || done.projectId !== projectId || (draftBefore?.done === done && !!draft && draftBefore.draft !== draft));
	useEffect(() => {
		if (stale) dismiss();
	}, [stale]);
	const shown = done && !stale && step !== "undone" ? done : null;
	return (
		<>
			{/* Always mounted: a live region that comes with its text is often not read out. */}
			<span role="status" aria-live="polite" className="sr-only">{shown ? titleOf(shown, t) : ""}</span>
			{shown && <Card voice={shown} undoable={step === "last"} />}
		</>
	);
}

const titleOf = (voice: NewVoice, t: Translate) => {
	const count = placesToCheck(voice);
	return count === 1 ? t("newVoice.title.one") : t("newVoice.title", { count });
};

function Card({ voice, undoable }: { voice: NewVoice; undoable: boolean }) {
	const { t } = useI18n();
	const phone = useIsMobile();
	const [open, setOpen] = useState(false);
	const title = titleOf(voice, t);
	const buttons = {
		play: voice.rows.length > 0 && <PlayPlacesButton label={t("newVoice.play")} places={() => voice.rows} />,
		undo: <UndoStepButton command={voice.command} why={undoable ? undefined : t("newVoice.undoLater")} onUndone={dismiss} />,
	};
	if (phone) {
		return (
			<div className="flex shrink-0 items-center gap-1 border-b px-2 py-1 text-sm" data-new-voice-card="">
				<button type="button" className="min-w-0 flex-1 truncate py-1 text-left" onClick={() => setOpen(true)} data-new-voice-open="">{title}</button>
				<DismissButton onDismiss={dismiss} />
				<Sheet modal={false} open={open} onOpenChange={setOpen}>
					<SheetContent side="bottom" className="flex max-h-[70dvh] flex-col gap-3 p-4" onOpenAutoFocus={(event) => event.preventDefault()}>
						<SheetTitle>{title}</SheetTitle>
						<div className="flex flex-wrap gap-2">
							{buttons.play}
							{buttons.undo}
						</div>
						<div className="min-h-0 flex-1 overflow-y-auto">
							<VoiceRows voice={voice} onChoose={() => setOpen(false)} />
						</div>
					</SheetContent>
				</Sheet>
			</div>
		);
	}
	return (
		<div className="bg-muted/40 flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-1.5 text-sm" data-new-voice-card="">
			<span className="font-medium">{title}</span>
			<div className="ml-auto flex items-center gap-1.5">
				{buttons.play}
				<Popover>
					<PopoverTrigger asChild>
						<Button variant="ghost" size="sm" className="h-7" data-new-voice-list="">{t("newVoice.show")}</Button>
					</PopoverTrigger>
					<PopoverContent align="end" className="max-h-96 w-96 overflow-y-auto p-0">
						<VoiceRows voice={voice} />
					</PopoverContent>
				</Popover>
				{buttons.undo}
				<DismissButton onDismiss={dismiss} />
			</div>
		</div>
	);
}

/** The places to look at, in the order of the timeline; choosing one goes there and selects its clip. */
export function VoiceRows({ voice, onChoose }: { voice: NewVoice; onChoose?: () => void }) {
	const editor = useEditor();
	const { t } = useI18n();
	const choose = (row: VoiceRow) => {
		const scene = editor.scenes.getActiveSceneOrNull();
		const track = row.kind !== "passage" && scene ? [...scene.tracks.overlay, scene.tracks.main, ...scene.tracks.audio].find(({ elements }) => elements.some(({ id }) => id === row.clip.id)) : undefined;
		if (track && row.kind !== "passage") editor.selection.setSelectedElements({ elements: [{ trackId: track.id, elementId: row.clip.id }] });
		editor.playback.seek({ time: mediaTimeFromSeconds({ seconds: row.start }) });
		editor.playback.revealPlayhead();
		onChoose?.();
	};
	const more = voice.rows.length - ROWS_SHOWN;
	const gone = voice.captionsGone;
	const notes = [
		voice.guessed && t("newVoice.guessed"),
		more > 0 && t("draftCard.more", { count: more }),
		voice.morePassages > 0 && t("newVoice.morePassages", { count: voice.morePassages }),
		gone.length > 0 && t("newVoice.captionsGone", { count: gone.length, captions: gone.slice(0, 5).map(quoted).join(", ") + (gone.length > 5 ? ", …" : "") }),
	].filter(Boolean) as string[];
	return (
		<>
			<ul className="flex flex-col divide-y" aria-label={titleOf(voice, t)}>
				{voice.rows.slice(0, ROWS_SHOWN).map((row) => (
					<li key={row.key}>
						<button type="button" className="hover:bg-accent focus-visible:bg-accent flex w-full gap-2 px-3 py-2 text-left text-sm outline-none pointer-coarse:min-h-11" onClick={() => choose(row)}>
							<span className="text-muted-foreground shrink-0 tabular-nums">{clock(row.start)}</span>
							<span className="min-w-0 flex-1 break-words">{rowText(row, t)}</span>
						</button>
					</li>
				))}
			</ul>
			{notes.map((note) => <p key={note} className="text-muted-foreground border-t px-3 py-2 text-xs break-words">{note}</p>)}
		</>
	);
}
