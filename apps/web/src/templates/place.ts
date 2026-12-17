// A design from the Templates panel put on the timeline by the person.
import type { EditorCore } from "@/core";
import { usePhoneSheet } from "@/components/editor/phone-sheet";
import { usePropertiesStore } from "@/components/editor/panels/properties/stores/properties-store";
import { FONT_WAIT_MS, loadFonts } from "@/fonts/google-fonts";
import type { Locale } from "@/i18n/locale";
import { getElementFonts } from "@/timeline/element-utils";
import { isPhoneLayout } from "@/timeline/components/layout";
import { waitAtMost } from "@/utils/abort";
import { isCoarsePointer } from "@/utils/platform";
import { addMediaTime, type MediaTime, ZERO_MEDIA_TIME } from "@/wasm";
import { type BuiltTemplate, buildTemplate } from "./build";
import { BUILT_IN_TEMPLATES } from "./built-in";
import type { Frame } from "./definition";
import { useTemplateFocus } from "./focus";
import { buildOwnTemplate } from "./build-own";
import { ownTemplate } from "./own";

/** One bopcut comes with, or else one of the person's own. */
async function builtFor(id: string, frame: Frame, locale: Locale): Promise<BuiltTemplate> {
	const definition = BUILT_IN_TEMPLATES.find((candidate) => candidate.id === id);
	return definition ? buildTemplate({ definition, frame, locale }) : buildOwnTemplate({ ...await ownTemplate(id), frame });
}

/** The fonts a design is set in, loaded (at most FONT_WAIT_MS), so it is measured and drawn in them. */
async function fontsOf({ scene }: BuiltTemplate): Promise<void> {
	await waitAtMost(loadFonts({ fonts: getElementFonts({ tracks: scene.tracks }) }), FONT_WAIT_MS).catch(() => {});
}

/** Asked for when a card starts to be dragged: the drop then rarely waits. */
export function prepareTemplate({ id, frame, locale }: { id: string; frame: Frame; locale: Locale }): void {
	void builtFor(id, frame, locale).then(fontsOf).catch(() => {});
}

/**
 * Puts the design on the timeline above the video, made for the Mix's own frame, and opens its fields with the
 * cursor in the first text. The playhead goes to where its start has played, so what is typed shows. False when
 * it was not placed: another project or scene opened meanwhile. Throws when one of the person's own cannot be read.
 */
export async function placeTemplate({ editor, id, locale, startTime, newTrackAt, trackId }: {
	editor: EditorCore; id: string; locale: Locale; startTime: MediaTime; newTrackAt?: number; trackId?: string;
}): Promise<boolean> {
	const frame = editor.project.getCanvasSizeOrNull();
	if (!frame) return false;
	const at = () => `${editor.project.getActiveOrNull()?.metadata.id} ${editor.scenes.getActiveSceneOrNull()?.id}`;
	const place = at();
	const built = await builtFor(id, frame, locale);
	await fontsOf(built);
	if (at() !== place) return false;
	const ref = editor.timeline.addTemplate({ ...built, startTime, newTrackAt, trackId });
	editor.selection.setSelectedElements({ elements: [ref] });
	editor.playback.seek({ time: addMediaTime({ a: startTime, b: built.scene.template?.in ?? ZERO_MEDIA_TIME }) });
	usePropertiesStore.getState().openTab({ elementType: "compound", tabId: "compound" });
	if (isPhoneLayout()) usePhoneSheet.getState().setSheet("properties");
	// On a touch screen the keyboard stays closed: it would cover the picture before it was seen.
	if (!isCoarsePointer()) useTemplateFocus.setState({ elementId: ref.elementId });
	return true;
}
