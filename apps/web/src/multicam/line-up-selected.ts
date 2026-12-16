// Line up by sound (#1816) from a clip's menu: the server compares the sound of the selected recordings while
// the person goes on editing, then one Undo step moves them into place. A notice says what moved, and for
// each recording that stayed, why.
import { toast } from "sonner";
import { create } from "zustand";
import { whenPreviewEnds } from "@/agent/bridge-core";
import { TracksSnapshotCommand } from "@/commands/timeline/tracks-snapshot";
import type { EditorCore } from "@/core";
import { getBrowserTranslator } from "@/i18n/browser";
import { localizeErrorDetail } from "@/i18n/error-details";
import type { createTranslator } from "@/i18n/translate";
import type { FrameRate } from "opencut-wasm";
import type { ElementRef, SceneTracks } from "@/timeline";
import { generateUUID } from "@/utils/id";
import { dismissToast } from "@/utils/toast";
import { MAX_RECORDINGS, placesNextTo } from "./line-up-answer";
import { chooseLineUp, type LinedUp, type LineUpChoice, type LineUpRow, placeLinedUp, recordingsIn } from "./line-up-clips";
import { requestLineUp } from "./line-up-request";

/** Whether recordings are being compared: one run at a time. */
export const useLiningUp = create<{ running: boolean }>(() => ({ running: false }));

/** Whether these clips can be lined up by sound: two or more recordings. */
export const canLineUp = (tracks: SceneTracks, clips: readonly ElementRef[]): boolean => clips.length > 1 && recordingsIn(tracks, clips).length > 1;

type Translate = ReturnType<typeof createTranslator>;
const STAYS = { weak: "lineUp.weak", "no-sound": "lineUp.noSound", cut: "lineUp.cut", speed: "lineUp.speed", locked: "lineUp.locked", outside: "lineUp.outside" } as const;

/** How many frames a recording is off at the start and the end of the part it shares: it is in place in the middle of it. */
const framesOff = ({ drift = 0 }: LineUpRow, { numerator, denominator }: FrameRate) => Math.round((Math.abs(drift) / 2) * (numerator / denominator));

/** What the notice says about it, under its title: who stayed and why, whose start was trimmed, and who drifts. */
export function lineUpNotes(rows: readonly LineUpRow[], fps: FrameRate, t: Translate): string[] {
	return rows.flatMap((row) => {
		if (row.why) return [t(STAYS[row.why], { name: row.name })];
		const frames = framesOff(row, fps);
		return [...(row.trimmed ? [t("lineUp.trimmed", { name: row.name })] : []), ...(frames >= 1 ? [t("lineUp.drifts", { name: row.name, frames })] : [])];
	});
}

/** The notice when it is done. */
export function lineUpNotice({ anchor, rows, moved }: Pick<LinedUp, "anchor" | "rows" | "moved">, t: Translate): { kind: "success" | "info" | "warning"; title: string } {
	const matched = rows.filter(({ why }) => !why);
	if (matched.length === 0) return { kind: "warning", title: t("lineUp.none") };
	if (moved === 0) return { kind: "info", title: t("lineUp.already") };
	return { kind: "success", title: matched.length === 1 ? t("lineUp.doneOne", { name: matched[0].name, anchor: anchor.name }) : t("lineUp.done", { count: matched.length, anchor: anchor.name }) };
}

/** Moves the selected recordings to where their sound matches. */
export async function lineUpSelected({ editor, clips, fetchImpl }: { editor: EditorCore; clips: readonly ElementRef[]; fetchImpl?: typeof fetch }): Promise<void> {
	const t = getBrowserTranslator();
	const project = editor.project.getActiveOrNull();
	const scene = editor.scenes.getActiveSceneOrNull();
	if (!project || !scene || useLiningUp.getState().running) return;
	const { fps } = project.settings;
	const hasSound = (mediaId: string) => {
		const asset = editor.media.getAssets().find(({ id }) => id === mediaId);
		return !!asset && asset.hasAudio !== false;
	};
	const choose = (tracks: SceneTracks): LineUpChoice => chooseLineUp({ tracks, refs: clips, fps, hasSound });
	const describe = (notes: string[]) => (notes.length ? notes.join("\n") : undefined);
	const first = choose(scene.tracks);
	if (!first.anchor || first.others.length === 0) {
		toast.info(t("lineUp.tooFew"), { duration: 8000, description: describe(lineUpNotes(first.left.map((each) => ({ ...each, clips: [], by: 0 })), fps, t)) });
		return;
	}
	const count = first.others.length + 1;
	if (count > MAX_RECORDINGS) {
		toast.info(t("lineUp.tooMany", { count, max: MAX_RECORDINGS }), { duration: 8000 });
		return;
	}
	const session = editor.project.getSessionSignal();
	const cancel = new AbortController();
	const signal = AbortSignal.any([cancel.signal, session]);
	const id = toast.loading(t("lineUp.running", { count }), {
		duration: Number.POSITIVE_INFINITY, action: { label: t("common.cancel"), onClick: () => cancel.abort() },
	});
	useLiningUp.setState({ running: true });
	try {
		const recordings = await requestLineUp({ projectId: project.metadata.id, media: [first.anchor, ...first.others].map(({ mediaId }) => mediaId), signal, fetchImpl });
		// Not under the person's hands: a drag ends first (Cancel does not wait for it).
		const free = await Promise.race([whenPreviewEnds({ timeoutMs: 60_000 }), new Promise<boolean>((resolve) => signal.addEventListener("abort", () => resolve(false), { once: true }))]);
		signal.throwIfAborted();
		// Clips may have been moved, trimmed or deleted meanwhile: they go into place from where they are now.
		const now = editor.scenes.getActiveScene();
		const choice = free && now.id === scene.id ? choose(now.tracks) : null;
		if (!choice?.anchor) {
			toast.info(t("lineUp.changed"), { id, duration: 8000, action: undefined });
			return;
		}
		const lined = placeLinedUp({ tracks: now.tracks, choice: { ...choice, anchor: choice.anchor }, places: placesNextTo(recordings, choice.anchor.mediaId), fps, newId: generateUUID });
		if (lined.moved > 0) {
			const selectedElements = [lined.anchor, ...lined.rows].flatMap((row) => row.clips);
			editor.command.named("history.lineUp", () => editor.command.execute({ command: new TracksSnapshotCommand({ before: now.tracks, after: lined.tracks, selectedElements, ripples: false }) }));
		}
		const { kind, title } = lineUpNotice(lined, t);
		const notes = lineUpNotes(lined.rows, fps, t);
		toast[kind](title, { id, duration: notes.length ? 12_000 : 6000, action: undefined, description: describe(notes) });
	} catch (error) {
		if (session.aborted) dismissToast(id);
		else if (signal.aborted) toast.info(t("lineUp.cancelled"), { id, duration: 4000, action: undefined });
		else toast.error(t("lineUp.failed"), { id, duration: 10_000, action: undefined, description: localizeErrorDetail(error instanceof Error ? error.message : String(error), t) });
	} finally {
		useLiningUp.setState({ running: false });
	}
}
