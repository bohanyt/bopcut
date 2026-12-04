import { useI18n } from "@/i18n/provider";
import { DraggableItem } from "@/components/editor/panels/assets/draggable-item";
import { PanelView } from "@/components/editor/panels/assets/views/base-panel";
import { useEditor } from "@/editor/use-editor";
import { DEFAULTS } from "@/timeline/defaults";
import { buildTextElement } from "@/timeline/element-utils";
import { fitNewTextToCanvas } from "@/text/fit-new-text";
import { prepareDefaultTextPreset, withDefaultTextStyle } from "@/text/default-preset";
import type { MediaTime } from "@/wasm";
import { useEffect } from "react";

export function TextView() {
	const { t } = useI18n();
	const editor = useEditor();
	const defaultTextLabel = t("text.default");
	// Read here, with its font, so a text dragged out of this panel already has it (and again as a drag
	// starts: the drop cannot wait for a read).
	useEffect(() => {
		void prepareDefaultTextPreset();
	}, []);

	const handleAddToTimeline = async ({ currentTime }: { currentTime: MediaTime }) => {
		const projectId = editor.project.getActiveOrNull()?.metadata.id;
		const sceneId = editor.scenes.getActiveSceneOrNull()?.id;
		const preset = await prepareDefaultTextPreset();
		// Another project or scene opened meanwhile: the text was meant for the one it was added in.
		if (editor.project.getActiveOrNull()?.metadata.id !== projectId || editor.scenes.getActiveSceneOrNull()?.id !== sceneId) return;
		const activeScene = editor.scenes.getActiveScene();
		if (!activeScene) return;

		// In the default preset's style, when one is set (#6); then sized to the frame.
		const built = withDefaultTextStyle(buildTextElement({
			// The text the card shows, in the UI's language.
			raw: { ...DEFAULTS.text.element, params: { ...DEFAULTS.text.element.params, content: defaultTextLabel } },
			startTime: currentTime,
		}), preset);
		const canvas = editor.project.getActiveOrNull()?.settings.canvasSize;
		const element = canvas ? fitNewTextToCanvas({ element: built, canvas }) : built;

		editor.timeline.insertElement({
			element,
			placement: { mode: "auto" },
		});
	};

	return (
		<PanelView title={t("common.text")}>
			<DraggableItem
				name={defaultTextLabel}
				preview={
					<div className="bg-accent flex size-full items-center justify-center rounded">
						<span className="text-xs select-none">{defaultTextLabel}</span>
					</div>
				}
				dragData={{
					id: "temp-text-id",
					type: DEFAULTS.text.element.type,
					name: DEFAULTS.text.element.name,
					content: defaultTextLabel,
				}}
				aspectRatio={1}
				onAddToTimeline={handleAddToTimeline}
				onDragStart={() => void prepareDefaultTextPreset()}
				shouldShowLabel={false}
			/>
		</PanelView>
	);
}
