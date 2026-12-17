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
import { addMediaTime, type MediaTime, mediaTimeFromSeconds } from "@/wasm";
import { buildTemplate } from "./build";
import { BUILT_IN_TEMPLATES } from "./built-in";
import type { Frame } from "./definition";
import { useTemplateFocus } from "./focus";

const builtFor = (id: string, frame: Frame, locale: Locale) => {
	const definition = BUILT_IN_TEMPLATES.find((candidate) => candidate.id === id);
	return definition && { definition, built: buildTemplate({ definition, frame, locale }) };
};

/** The fonts a design is set in, loaded (at most FONT_WAIT_MS), so it is measured and drawn in them. */
async function fontsOf({ scene }: ReturnType<typeof buildTemplate>): Promise<void> {
	await waitAtMost(loadFonts({ fonts: getElementFonts({ tracks: scene.tracks }) }), FONT_WAIT_MS).catch(() => {});
}

/** Asked for when a card starts to be dragged: the drop then rarely waits. */
export function prepareTemplate({ id, frame, locale }: { id: string; frame: Frame; locale: Locale }): void {
	const found = builtFor(id, frame, locale);
	if (found) void fontsOf(found.built);
}

/**
 * Puts the design on the timeline above the video, made for the Mix's own frame, and opens its fields with the
 * cursor in the first text. The playhead goes to where its start has played, so what is typed shows. False when
 * it was not placed: another project or scene opened meanwhile.
 */
export async function placeTemplate({ editor, id, locale, startTime, newTrackAt, trackId }: {
	editor: EditorCore; id: string; locale: Locale; startTime: MediaTime; newTrackAt?: number; trackId?: string;
}): Promise<boolean> {
	const frame = editor.project.getCanvasSizeOrNull();
	const found = frame && builtFor(id, frame, locale);
	if (!found) return false;
	const at = () => `${editor.project.getActiveOrNull()?.metadata.id} ${editor.scenes.getActiveSceneOrNull()?.id}`;
	const place = at();
	await fontsOf(found.built);
	if (at() !== place) return false;
	const ref = editor.timeline.addTemplate({ ...found.built, startTime, newTrackAt, trackId });
	editor.selection.setSelectedElements({ elements: [ref] });
	editor.playback.seek({ time: addMediaTime({ a: startTime, b: mediaTimeFromSeconds({ seconds: found.definition.in }) }) });
	usePropertiesStore.getState().openTab({ elementType: "compound", tabId: "compound" });
	if (isPhoneLayout()) usePhoneSheet.getState().setSheet("properties");
	// On a touch screen the keyboard stays closed: it would cover the picture before it was seen.
	if (!isCoarsePointer()) useTemplateFocus.setState({ elementId: ref.elementId });
	return true;
}
