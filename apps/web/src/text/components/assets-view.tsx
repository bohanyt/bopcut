import { useI18n } from "@/i18n/provider";
import { DraggableItem } from "@/components/editor/panels/assets/draggable-item";
import { PanelView } from "@/components/editor/panels/assets/views/base-panel";
import { useEditor } from "@/editor/use-editor";
import { FONT_WAIT_MS, loadFonts } from "@/fonts/google-fonts";
import { DEFAULTS } from "@/timeline/defaults";
import { buildTextElement } from "@/timeline/element-utils";
import { fitNewTextToCanvas } from "@/text/fit-new-text";
import { prepareDefaultTextPreset, withDefaultTextStyle } from "@/text/default-preset";
import { loadTextPresets, onTextPresetSaved, type TextStylePreset } from "@/text/presets";
import { waitAtMost } from "@/utils/abort";
import type { MediaTime } from "@/wasm";
import { type CSSProperties, useEffect, useState } from "react";

/** The font a preset names, loaded (at most FONT_WAIT_MS), so its text is measured in it. */
async function loadPresetFont(preset: TextStylePreset): Promise<void> {
	const family = preset.style.fontFamily;
	if (typeof family === "string" && family) await waitAtMost(loadFonts({ families: [family] }), FONT_WAIT_MS);
}

/** A card's look from a preset: its font, colours and weight, on its background when it has one. */
export function presetCardStyle(preset: TextStylePreset): CSSProperties {
	const { style } = preset;
	const text = (key: string) => (typeof style[key] === "string" ? (style[key] as string) : undefined);
	return {
		fontFamily: text("fontFamily"),
		// New text is white unless a style says otherwise.
		color: text("color") ?? "#ffffff",
		fontWeight: text("fontWeight") ?? (typeof style.fontWeight === "number" ? style.fontWeight : undefined),
		fontStyle: text("fontStyle"),
		backgroundColor: style["background.enabled"] === true ? text("background.color") : undefined,
	};
}

/**
 * The Text tab: Default text, then each saved text style as a card of its own. A click adds text at the
 * playhead, a drag where it is dropped, already in that style (Default text in the default preset's,
 * when one is set). The styles are read as the tab opens and again after one is saved here; nothing is written.
 */
export function TextView() {
	const { t } = useI18n();
	const editor = useEditor();
	const defaultTextLabel = t("text.default");
	const [presets, setPresets] = useState<TextStylePreset[]>([]);
	// Read here, with its font, so a text dragged out of this panel already has it (and again as a drag
	// starts: the drop cannot wait for a read).
	useEffect(() => {
		void prepareDefaultTextPreset();
		let current = true;
		const read = () =>
			loadTextPresets()
				.then((list) => {
					if (!current) return;
					setPresets(list);
					// The cards show each style in its own font.
					const families = [...new Set(list.map(({ style }) => style.fontFamily).filter((family): family is string => typeof family === "string" && !!family))];
					if (families.length) loadFonts({ families }).catch(() => {});
				})
				.catch((error) => console.error("Failed to load text presets:", error));
		void read();
		// A style saved in Properties gets its card (or its new look) while this tab is open.
		const off = onTextPresetSaved(() => void read());
		return () => {
			current = false;
			off();
		};
	}, []);

	const addText = async ({ currentTime, preset }: { currentTime: MediaTime; preset?: TextStylePreset }) => {
		const projectId = editor.project.getActiveOrNull()?.metadata.id;
		const sceneId = editor.scenes.getActiveSceneOrNull()?.id;
		const style = preset ? (await loadPresetFont(preset), preset) : await prepareDefaultTextPreset();
		// Another project or scene opened meanwhile: the text was meant for the one it was added in.
		if (editor.project.getActiveOrNull()?.metadata.id !== projectId || editor.scenes.getActiveSceneOrNull()?.id !== sceneId) return false;
		const activeScene = editor.scenes.getActiveScene();
		if (!activeScene) return false;

		// In the card's style (Default text: the default preset's, when one is set, #6); then sized to the frame.
		const built = withDefaultTextStyle(buildTextElement({
			// The text the card shows, in the UI's language.
			raw: { ...DEFAULTS.text.element, params: { ...DEFAULTS.text.element.params, content: defaultTextLabel } },
			startTime: currentTime,
		}), style);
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
				{presets.map((preset) => (
					<DraggableItem
						key={preset.name}
						name={preset.name}
						preview={
							// A dark surface whatever the theme, as text usually sits on video: white text stays visible.
							<div className="flex size-full items-center justify-center overflow-hidden rounded bg-neutral-800 p-1" data-text-preset-card={preset.name}>
								<span className="line-clamp-2 rounded-sm px-1.5 text-center text-lg leading-tight break-words select-none" style={presetCardStyle(preset)}>
									{preset.name}
								</span>
							</div>
						}
						dragData={dragData(preset)}
						addLabel={t("text.addInStyle", { name: preset.name })}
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
