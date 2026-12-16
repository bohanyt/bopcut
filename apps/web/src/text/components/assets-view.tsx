import { useI18n } from "@/i18n/provider";
import { DraggableItem } from "@/components/editor/panels/assets/draggable-item";
import { PanelView } from "@/components/editor/panels/assets/views/base-panel";
import { useEditor } from "@/editor/use-editor";
import { FONT_WAIT_MS, loadFonts } from "@/fonts/google-fonts";
import { DEFAULTS } from "@/timeline/defaults";
import { buildTextElement } from "@/timeline/element-utils";
import { fitNewTextToCanvas } from "@/text/fit-new-text";
import { prepareDefaultTextPreset, withDefaultTextStyle } from "@/text/default-preset";
import { is3dPreset, presetFonts, type TextStylePreset } from "@/text/presets";
import { new3dText } from "@/text3d/looks";
import { useTextPresets } from "@/text/use-text-presets";
import { drawnThickness, textCardStyle } from "@/text/preset-card-style";
import { Solid3dBadge } from "@/text3d/components/solid-3d-badge";
import { waitAtMost } from "@/utils/abort";
import type { MediaTime } from "@/wasm";
import { useEffect } from "react";

/** The font faces a preset's text uses, loaded (at most FONT_WAIT_MS), so its text is measured in them. */
async function loadPresetFont(preset: TextStylePreset): Promise<void> {
	const fonts = presetFonts(preset.style);
	if (fonts.length) await waitAtMost(loadFonts({ fonts }), FONT_WAIT_MS);
}

/**
 * The Text tab: Default text, 3D text, then each saved text style as a card of its own. A click adds text at the
 * playhead, a drag where it is dropped, already in that style (Default text and 3D text in the default preset's,
 * when one is set). The styles are read as the tab opens and again after one is saved or deleted here; nothing is written.
 */
export function TextView() {
	const { t } = useI18n();
	const editor = useEditor();
	const defaultTextLabel = t("text.default");
	const solidTextLabel = t("params.text3d");
	// The cards show each style in its own font; a style saved or deleted in Properties updates them.
	const presets = useTextPresets();
	// Read here, with its font, so a text dragged out of this panel already has it (and again as a drag
	// starts: the drop cannot wait for a read).
	useEffect(() => {
		void prepareDefaultTextPreset();
	}, []);

	const addText = async ({ currentTime, preset, solid }: { currentTime: MediaTime; preset?: TextStylePreset; solid?: boolean }) => {
		const projectId = editor.project.getActiveOrNull()?.metadata.id;
		const sceneId = editor.scenes.getActiveSceneOrNull()?.id;
		const style = preset ? (await loadPresetFont(preset), preset) : await prepareDefaultTextPreset();
		// Another project or scene opened meanwhile: the text was meant for the one it was added in.
		if (editor.project.getActiveOrNull()?.metadata.id !== projectId || editor.scenes.getActiveSceneOrNull()?.id !== sceneId) return false;
		const activeScene = editor.scenes.getActiveScene();
		if (!activeScene) return false;

		// In the card's style (Default text: the default preset's, when one is set, #6); then sized to the frame.
		const plain = buildTextElement({
			// The text the card shows, in the UI's language.
			raw: { ...DEFAULTS.text.element, params: { ...DEFAULTS.text.element.params, content: solid ? solidTextLabel : defaultTextLabel } },
			startTime: currentTime,
		});
		const built = solid ? new3dText(plain, style) : withDefaultTextStyle(plain, style);
		const canvas = editor.project.getCanvasSizeOrNull();
		const element = canvas ? fitNewTextToCanvas({ element: built, canvas }) : built;

		editor.timeline.insertElement({
			element,
			placement: { mode: "auto" },
		});
	};

	const dragData = (preset?: TextStylePreset) => ({
		id: "temp-text-id",
		type: DEFAULTS.text.element.type,
		name: DEFAULTS.text.element.name,
		content: defaultTextLabel,
		...(preset ? { preset } : {}),
	});

	return (
		<PanelView title={t("common.text")}>
			<div className="grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(120px, 1fr))" }} data-text-cards>
				<DraggableItem
					name={defaultTextLabel}
					preview={
						<div className="bg-accent flex size-full items-center justify-center rounded">
							<span className="text-sm select-none">{defaultTextLabel}</span>
						</div>
					}
					dragData={dragData()}
					aspectRatio={16 / 9}
					onAddToTimeline={({ currentTime }) => addText({ currentTime })}
					onDragStart={() => void prepareDefaultTextPreset()}
					shouldShowLabel={false}
					containerClassName="w-full"
				/>
				<DraggableItem
					name={solidTextLabel}
					preview={
						<div className="flex size-full items-center justify-center overflow-hidden rounded bg-neutral-800" data-text-3d-card>
							<span className="text-2xl font-extrabold text-white select-none" style={{ transform: "perspective(140px) rotateY(-24deg) rotateX(8deg)", ...drawnThickness("#8f96a8", 7) }}>
								{solidTextLabel}
							</span>
						</div>
					}
					dragData={{ ...dragData(), content: solidTextLabel, solid: true }}
					addLabel={t("text3d.add")}
					aspectRatio={16 / 9}
					onAddToTimeline={({ currentTime }) => addText({ currentTime, solid: true })}
					onDragStart={() => void prepareDefaultTextPreset()}
					shouldShowLabel={false}
					containerClassName="w-full"
				/>
				{presets.map((preset) => (
					<DraggableItem
						key={preset.name}
						name={preset.name}
						preview={
							// A dark surface whatever the theme, as text usually sits on video: white text stays visible.
							<div className="relative flex size-full items-center justify-center overflow-hidden rounded bg-neutral-800 p-1" data-text-preset-card={preset.name}>
								<span className="line-clamp-2 rounded-sm px-1.5 text-center text-lg leading-tight break-words select-none" style={textCardStyle(preset)}>
									{preset.name}
								</span>
								{is3dPreset(preset) && <Solid3dBadge className="absolute top-1 left-1 border-white/40 text-white/90" />}
							</div>
						}
						dragData={dragData(preset)}
						addLabel={t(preset.animation ? "text.addInStyleAnimated" : "text.addInStyle", { name: preset.name })}
						aspectRatio={16 / 9}
						onAddToTimeline={({ currentTime }) => addText({ currentTime, preset })}
						onDragStart={() => void loadPresetFont(preset)}
						shouldShowLabel={false}
						containerClassName="w-full"
					/>
				))}
			</div>
		</PanelView>
	);
}
