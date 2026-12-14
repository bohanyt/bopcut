// Normalize loudness in the editor: each chosen clip is mixed alone and measured (media/clip-loudness),
// then their volumes change together as one Undo step. A notice shows the progress and can cancel it;
// the person keeps editing meanwhile, and a clip changed, locked or deleted while it was measured stays
// as it is.
import { create } from "zustand";
import { toast } from "sonner";
import type { EditorCore } from "@/core";
import { getBrowserTranslator } from "@/i18n/browser";
import { localizeErrorDetail } from "@/i18n/error-details";
import {
	ClipUnreadable, findNormalizeShift, hasNormalizableSound, levelDependent, measureClipLevel,
	NORMALIZE_TARGETS, type NormalizeResult, type NormalizeTarget, volumeRoom, volumeShiftPatch,
} from "@/media/clip-loudness";
import { lockedRefs } from "@/timeline/lock";
import type { ElementRef, TimelineElement } from "@/timeline/types";
import type { ElementUpdate } from "@/timeline/update-pipeline";
import { dismissToast } from "@/utils/toast";

/** Whether clips are being measured: the Normalize buttons wait meanwhile. */
export const useNormalizing = create<{ running: boolean }>(() => ({ running: false }));

/** Peaks over this (dBFS) are worth a limiter: the preview clips them. */
const PEAK_WARNING = 0;

/** The clips among `refs` whose volume Normalize loudness sets, as their refs. */
export function normalizableClips(editor: EditorCore, refs: readonly ElementRef[]): ElementRef[] {
	const assets = new Map(editor.media.getAssets().map((asset) => [asset.id, asset]));
	return editor.timeline.getElementsWithTracks({ elements: [...refs] })
		.filter(({ element }) => hasNormalizableSound(element, element.type !== "video" || assets.get(element.mediaId)?.hasAudio !== false))
		.map(({ track, element }) => ({ trackId: track.id, elementId: element.id }));
}

/** The clips the clip menu works on: the selected ones when this clip is among them, else this one. */
export function menuClips(editor: EditorCore, clip: ElementRef, selected: readonly ElementRef[]): ElementRef[] {
	const among = selected.some(({ elementId }) => elementId === clip.elementId);
	return normalizableClips(editor, among ? selected : [clip]);
}

const signed = (value: number) => `${value > 0 ? "+" : ""}${value.toFixed(1)}`;

/** Brings each clip to the loudness target, as one Undo step. */
export async function normalizeLoudness({ editor, clips, target }: { editor: EditorCore; clips: readonly ElementRef[]; target: NormalizeTarget }) {
	const t = getBrowserTranslator();
	const lufs = NORMALIZE_TARGETS[target];
	const tracks = editor.scenes.getActiveSceneOrNull()?.tracks;
	if (!tracks || useNormalizing.getState().running) return;
	const locked = new Set(lockedRefs(tracks, [...clips]).map(({ elementId }) => elementId));
	const found = editor.timeline.getElementsWithTracks({ elements: normalizableClips(editor, clips) });
	const chosen = found.filter(({ element }) => !locked.has(element.id));
	const lockedNames = found.filter(({ element }) => locked.has(element.id)).map(({ element }) => element.name);
	if (!chosen.length) {
		toast.info(lockedNames.length ? t("loudness.locked", { names: lockedNames.join(", ") }) : t("loudness.none"));
		return;
	}

	const scenes = editor.scenes.getScenes();
	const mediaAssets = editor.media.getAssets();
	const sessionSignal = editor.project.getSessionSignal();
	const cancel = new AbortController();
	const signal = AbortSignal.any([cancel.signal, sessionSignal]);
	const count = chosen.length;
	// The first measurement of each clip moves the share of all clips measured; a check at the new volume
	// counts its own percent, so the number never goes back.
	const progressText = (index: number, done: number, check: boolean) => {
		if (check) {
			const percent = Math.floor(done * 100);
			return count === 1 ? t("loudness.checking", { percent }) : t("loudness.checkingMany", { index: index + 1, count, percent });
		}
		const percent = Math.floor(((index + done) / count) * 100);
		return count === 1 ? t("loudness.measuring", { percent }) : t("loudness.measuringMany", { index: index + 1, count, percent });
	};
	let shown = "";
	const id = toast.loading(progressText(0, 0, false), {
		duration: Number.POSITIVE_INFINITY,
		action: { label: t("common.cancel"), onClick: () => cancel.abort() },
	});
	useNormalizing.setState({ running: true });
	try {
		const measured: Array<{ ref: ElementRef; element: TimelineElement; result: NormalizeResult }> = [];
		const silent: string[] = [];
		const unreadable: string[] = [];
		for (const [index, { track, element }] of chosen.entries()) {
			const ref = { trackId: track.id, elementId: element.id };
			let passes = 0;
			try {
				const result = await findNormalizeShift({
					target: lufs, room: volumeRoom(element), checks: levelDependent(element),
					measure: (shift) => {
						const check = passes++ > 0;
						const onProgress = (done: number) => {
							const text = progressText(index, done, check);
							if (text !== shown) toast.loading((shown = text), { id });
						};
						return measureClipLevel({ tracks, scenes, mediaAssets, clip: ref, shift, signal, onProgress });
					},
				});
				if (result) measured.push({ ref, element, result });
				else silent.push(element.name);
			} catch (error) {
				if (!(error instanceof ClipUnreadable) || signal.aborted) throw error;
				unreadable.push(element.name);
			}
		}

		// Only clips that are still as they were measured change.
		const tracksNow = editor.scenes.getActiveSceneOrNull()?.tracks;
		const lockedNow = new Set(tracksNow ? lockedRefs(tracksNow, measured.map(({ ref }) => ref)).map(({ elementId }) => elementId) : []);
		const current = new Map(editor.timeline.getElementsWithTracks({ elements: measured.map(({ ref }) => ref) })
			.map(({ element }) => [element.id, element]));
		const changed: string[] = [];
		const applied: typeof measured = [];
		const updates: ElementUpdate[] = [];
		for (const entry of measured) {
			if (current.get(entry.element.id) !== entry.element || lockedNow.has(entry.element.id)) {
				changed.push(entry.element.name);
				continue;
			}
			applied.push(entry);
			if (entry.result.shift !== 0) updates.push({ ...entry.ref, patch: volumeShiftPatch(entry.element, entry.result.shift) });
		}
		if (updates.length) editor.timeline.updateElements({ updates });

		const notes = [
			lockedNames.length && t("loudness.locked", { names: lockedNames.join(", ") }),
			silent.length && t("loudness.silent", { names: silent.join(", ") }),
			unreadable.length && t("loudness.unreadable", { names: unreadable.join(", ") }),
			changed.length && t("loudness.changed", { names: changed.join(", ") }),
		];
		const short = applied.filter(({ result }) => result.limited).map(({ element }) => element.name);
		const peaking = applied.filter(({ result }) => result.after.peak > PEAK_WARNING).map(({ element }) => element.name);
		if (short.length) notes.push(t("loudness.short", { names: short.join(", ") }));
		if (peaking.length) notes.push(t("loudness.peaks", { names: peaking.join(", ") }));
		const description = notes.filter(Boolean).join("\n") || undefined;
		if (!applied.length) {
			toast.warning(t("loudness.nothing"), { id, description, duration: 10_000, action: undefined });
			return;
		}
		const one = applied.length === 1 ? applied[0] : null;
		const title = one
			? t("loudness.doneOne", { name: one.element.name, before: one.result.before.loudness.toFixed(1), after: one.result.after.loudness.toFixed(1), shift: signed(one.result.shift) })
			: t("loudness.doneMany", { count: applied.length, target: lufs });
		toast.success(title, { id, description, duration: description ? 10_000 : 6000, action: undefined });
	} catch (error) {
		if (signal.aborted) {
			if (sessionSignal.aborted) dismissToast(id);
			else toast.info(t("loudness.cancelled"), { id, duration: 4000, action: undefined });
			return;
		}
		toast.error(t("loudness.failed"), { id, duration: 10_000, action: undefined, description: localizeErrorDetail(error instanceof Error ? error.message : String(error), t) });
	} finally {
		useNormalizing.setState({ running: false });
	}
}
