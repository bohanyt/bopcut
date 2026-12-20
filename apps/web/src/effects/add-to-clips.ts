import { toast } from "sonner";
import type { EditorCore } from "@/core";
import { effectClipTypes } from "@/effects";
import { GREEN_SCREEN_EFFECT } from "@/effects/definitions/green-screen";
import { OUTLINE_EFFECT } from "@/effects/definitions/outline";
import { getBrowserTranslator } from "@/i18n/browser";
import type { ParamValues } from "@/params";
import type { ElementRef } from "@/timeline/types";
import { clipPicture, GUESS_WIDTH, hasOwnPicture } from "./green-screen/clip-picture";
import { guessKeyColor } from "./green-screen/key-color";

/** A slow file does not hold the effect back longer than this: it then starts with the usual green. */
const GUESS_WAIT_MS = 4000;

type Guess = (clip: ElementRef) => Promise<string | null>;

const within = <T>(work: Promise<T>, ms: number): Promise<T | null> => {
	let timer: ReturnType<typeof setTimeout>;
	return Promise.race([work, new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), ms); })]).finally(() => clearTimeout(timer));
};

/**
 * Puts an effect on clips as one Undo step. A green screen first looks at each clip's picture, at the
 * playhead or the clip's nearest end, for the color to take out, once per media file. Clips the effect
 * does not work on are left alone. `added` is how many got it, `unsure` how many of them show no green
 * or blue screen.
 */
export async function addEffectToClips({ editor, elements, effectType, guess }: {
	editor: EditorCore; elements: readonly ElementRef[]; effectType: string;
	/** For tests: how a clip's screen color is found. */
	guess?: Guess;
}): Promise<{ added: number; unsure: number }> {
	const suits = () => editor.timeline.getElementsWithTracks({ elements: [...elements] })
		.filter(({ element }) => (effectClipTypes(effectType) as readonly string[]).includes(element.type))
		.map(({ track, element }) => ({ element, ref: { trackId: track.id, elementId: element.id } }));
	const clips = suits();
	if (!clips.length) return { added: 0, unsure: 0 };
	if (effectType !== GREEN_SCREEN_EFFECT) {
		editor.timeline.addClipEffects({ elements: clips.map(({ ref }) => ref), effectType });
		return { added: clips.length, unsure: 0 };
	}

	const at = editor.playback.getCurrentTime();
	const found = new Map<string, Promise<string | null>>();
	const colorOf = (clip: (typeof clips)[number]): Promise<string | null> => {
		const { element, ref } = clip;
		if (!hasOwnPicture(element)) return Promise.resolve(null);
		let color = found.get(element.mediaId);
		if (!color) {
			const read = guess ? guess(ref) : clipPicture({ editor, clip: element, at, maxWidth: GUESS_WIDTH }).then(guessKeyColor);
			color = within(read, GUESS_WAIT_MS).catch((error) => {
				console.warn("Could not read the clip's picture for its screen color:", error);
				return null;
			});
			found.set(element.mediaId, color);
		}
		return color;
	};
	const colors = new Map<string, string | null>();
	await Promise.all(clips.map(async (clip) => colors.set(clip.ref.elementId, await colorOf(clip))));
	// The timeline may have changed while the pictures were read.
	const now = suits();
	if (!now.length) return { added: 0, unsure: 0 };
	editor.timeline.addClipEffects({
		effectType,
		elements: now.map(({ ref }): ElementRef & { params?: ParamValues } => {
			const color = colors.get(ref.elementId);
			return color ? { ...ref, params: { color } } : ref;
		}),
	});
	return { added: now.length, unsure: now.filter(({ ref }) => !colors.get(ref.elementId)).length };
}

/** The same from the editor, with a word to the person when there is no clip for it or no screen was found. */
export async function addEffectFromEditor(args: { editor: EditorCore; elements: readonly ElementRef[]; effectType: string }): Promise<void> {
	const { added, unsure } = await addEffectToClips(args);
	const t = getBrowserTranslator();
	if (args.effectType === OUTLINE_EFFECT && !added) toast.info(t("outline.needsClip"));
	if (args.effectType !== GREEN_SCREEN_EFFECT) return;
	if (!added) toast.info(t("greenScreen.needsClip"));
	else if (unsure) toast.info(t("greenScreen.noScreen"));
}
