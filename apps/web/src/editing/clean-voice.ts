// Clean voice: a ready chain on a speech clip — the noise gate softens the room between words, the
// equalizer cuts rumble and mud and lifts clarity, the compressor evens the voice, the de-esser tames S
// sounds — and its volume set so the clip, with that chain, measures the voice loudness target. The
// chain and the volume change together, as one Undo step; each effect stays in Audio effects to change.
// Reduce noise (the server's spectral clean-up) stays its own tool: it makes a new clip.
import { toast } from "sonner";
import type { EditorCore } from "@/core";
import { getBrowserTranslator } from "@/i18n/browser";
import { localizeErrorDetail } from "@/i18n/error-details";
import { insertRecommended, readAudioChain, writeAudioChain, type AudioFx } from "@/media/audio-chain";
import { COMP_PRESET_SETTINGS, writeCompressor } from "@/media/audio-compressor";
import { DYNAMICS_SPECS, writeDynamics } from "@/media/audio-dynamics";
import { EQ_PRESET_BANDS, writeEq } from "@/media/audio-eq";
import {
	ClipUnreadable, findNormalizeShift, measureClipLevel, NORMALIZE_TARGETS, type NormalizeResult, volumeRoom, volumeShiftPatch,
} from "@/media/clip-loudness";
import type { ParamValue } from "@/params";
import { updateElementInSceneTracks } from "@/timeline/track-element-update";
import { lockedRefs } from "@/timeline/lock";
import type { ElementRef, TimelineElement } from "@/timeline/types";
import { dismissToast } from "@/utils/toast";
import { useNormalizing } from "./normalize-loudness";

/** The effects Clean voice sets, in the order they run, and the starting point each takes. */
export const CLEAN_VOICE_CHAIN: readonly AudioFx[] = ["gate", "eq", "comp", "deess"];
const GATE = DYNAMICS_SPECS.gate.presets.softenRoom;
const DEESS = DYNAMICS_SPECS.deess.presets.gentle;

/** Whether Clean voice works on the clip: one that plays its own sound, other than a library sound (music, effects). */
export function canCleanVoice(element: TimelineElement): boolean {
	if (element.type === "audio") return element.sourceType !== "library";
	return element.type === "video" && element.isSourceAudioEnabled !== false;
}

/**
 * The settings Clean voice writes: the gate, equalizer, compressor and de-esser on with their voice
 * presets, every other effect the clip has left as it is, and the four in the chain (one already
 * there keeps its place, a new one takes its recommended place).
 */
export function cleanVoicePatch(params: Record<string, unknown>): Record<string, ParamValue> {
	let chain = readAudioChain(params);
	for (const fx of CLEAN_VOICE_CHAIN) chain = insertRecommended(chain, fx);
	return {
		...writeDynamics("gate", { on: true, values: GATE }),
		...writeEq({ bands: EQ_PRESET_BANDS.clearVoice }),
		...writeCompressor({ ...COMP_PRESET_SETTINGS.podcastVoice, on: true }),
		...writeDynamics("deess", { on: true, values: DEESS }),
		...writeAudioChain(chain),
	};
}

/** The clip with the patch over its settings, as the timeline applies a change. */
function withParams(element: TimelineElement, patch: Record<string, ParamValue>): TimelineElement {
	return { ...element, params: { ...element.params, ...patch } } as TimelineElement;
}

/** Cleans the clip's voice: the chain, and the volume that brings it to the voice target, as one Undo step. */
export async function cleanVoice({ editor, clip }: { editor: EditorCore; clip: ElementRef }) {
	const t = getBrowserTranslator();
	const tracks = editor.scenes.getActiveSceneOrNull()?.tracks;
	if (!tracks || useNormalizing.getState().running) return;
	const element = editor.timeline.getElementsWithTracks({ elements: [clip] })[0]?.element;
	if (!element || !canCleanVoice(element)) return;
	if (lockedRefs(tracks, [clip]).length) {
		toast.info(t("loudness.locked", { names: element.name }));
		return;
	}

	const patch = cleanVoicePatch(element.params as Record<string, unknown>);
	// Measured as it will sound: with the chain on.
	const cleaned = updateElementInSceneTracks({ tracks, trackId: clip.trackId, elementId: clip.elementId, update: (e) => withParams(e, patch) });
	const target = NORMALIZE_TARGETS.voice;
	const scenes = editor.scenes.getScenes();
	const mediaAssets = editor.media.getAssets();
	const sessionSignal = editor.project.getSessionSignal();
	const cancel = new AbortController();
	const signal = AbortSignal.any([cancel.signal, sessionSignal]);
	let shown = "";
	const id = toast.loading((shown = t("cleanVoice.running", { name: element.name, percent: 0 })), {
		duration: Number.POSITIVE_INFINITY,
		action: { label: t("common.cancel"), onClick: () => cancel.abort() },
	});
	useNormalizing.setState({ running: true });
	try {
		// The chain's compressor and gate depend on the level: the volume is checked at its new value.
		let passes = 0;
		let result: NormalizeResult | null = null;
		let note: string | undefined;
		try {
			result = await findNormalizeShift({
				target, room: volumeRoom(element), checks: true,
				measure: (shift) => {
					const pass = passes++;
					return measureClipLevel({
						tracks: cleaned, scenes, mediaAssets, clip, shift, signal,
						onProgress: (done) => {
							// The first measurement is most of the work; the checks share the rest.
							const percent = Math.floor(pass === 0 ? done * 60 : 60 + Math.min(1, (pass - 1 + done) / 2) * 40);
							const text = t("cleanVoice.running", { name: element.name, percent });
							if (text !== shown) toast.loading((shown = text), { id });
						},
					});
				},
			});
			if (!result) note = t("cleanVoice.silent");
		} catch (error) {
			if (!(error instanceof ClipUnreadable) || signal.aborted) throw error;
			note = t("cleanVoice.unreadable");
		}

		// A clip changed or locked meanwhile stays as it is.
		const tracksNow = editor.scenes.getActiveSceneOrNull()?.tracks;
		const now = editor.timeline.getElementsWithTracks({ elements: [clip] })[0]?.element;
		if (now !== element || !tracksNow || lockedRefs(tracksNow, [clip]).length) {
			toast.warning(t("cleanVoice.changed", { name: element.name }), { id, duration: 10_000, action: undefined });
			return;
		}
		const volume = result && result.shift !== 0 ? volumeShiftPatch(element, result.shift) : null;
		const change: Partial<TimelineElement> = { ...volume, params: { ...patch, ...volume?.params } } as Partial<TimelineElement>;
		editor.timeline.updateElements({ updates: [{ ...clip, patch: change }] });
		const notes = [note];
		if (result?.limited) notes.push(t("loudness.short", { names: element.name }));
		if (result && result.after.peak > 0) notes.push(t("loudness.peaks", { names: element.name }));
		const description = notes.filter(Boolean).join("\n") || undefined;
		const title = result
			? t("cleanVoice.done", { name: element.name, after: result.after.loudness.toFixed(1) })
			: t("cleanVoice.doneChainOnly", { name: element.name });
		toast.success(title, { id, description, duration: description ? 10_000 : 6000, action: undefined });
	} catch (error) {
		if (signal.aborted) {
			if (sessionSignal.aborted) dismissToast(id);
			else toast.info(t("cleanVoice.cancelled"), { id, duration: 4000, action: undefined });
			return;
		}
		toast.error(t("cleanVoice.failed"), { id, duration: 10_000, action: undefined, description: localizeErrorDetail(error instanceof Error ? error.message : String(error), t) });
	} finally {
		useNormalizing.setState({ running: false });
	}
}
