"use client";

import { useI18n } from "@/i18n/provider";
import { useEffect, useRef, useCallback } from "react";
import { PanelView } from "@/components/editor/panels/assets/views/base-panel";
import { DraggableItem } from "@/components/editor/panels/assets/draggable-item";
import { effectClipTypes, effectsRegistry } from "@/effects";
import { addEffectFromEditor } from "@/effects/add-to-clips";
import { ZOOM_EFFECT } from "@/effects/definitions/looks";
import { effectPreviewService } from "@/services/renderer/effect-preview";
import { useEditor } from "@/editor/use-editor";
import { buildEffectElement } from "@/timeline/element-utils";
import { underTitles } from "@/timeline/placement/insert-index";
import type { EffectDefinition } from "@/effects/types";
import type { EditorCore } from "@/core";

/** Selected clips that can take the effect. */
function clipEffectTargets({ editor, effect }: { editor: EditorCore; effect: EffectDefinition }) {
	const types: readonly string[] = effectClipTypes(effect.type);
	return editor.timeline
		.getElementsWithTracks({ elements: editor.selection.getSelectedElements() })
		.filter(({ element }) => types.includes(element.type))
		.map(({ track, element }) => ({ trackId: track.id, elementId: element.id }));
}

export function EffectsView() {
	const { t } = useI18n();
	const effects = effectsRegistry.getAll();

	return (
		<PanelView title={t("properties.effects")}>
			<EffectsGrid effects={effects} />
		</PanelView>
	);
}

function EffectsGrid({ effects }: { effects: EffectDefinition[] }) {
	return (
		<div
			className="grid gap-2"
			style={{ gridTemplateColumns: "repeat(auto-fill, minmax(96px, 1fr))" }}
		>
			{effects.map((effect) => (
				<EffectItem key={effect.type} effect={effect} />
			))}
		</div>
	);
}

function EffectPreviewCanvas({ effectType }: { effectType: string }) {
	const canvasRef = useRef<HTMLCanvasElement>(null);

	useEffect(() => {
		const render = () => {
			if (canvasRef.current) {
				effectPreviewService.renderPreview({
					effectType,
					params: {},
					targetCanvas: canvasRef.current,
				});
			}
		};

		render();
		return effectPreviewService.onPreviewImageReady({ callback: render });
	}, [effectType]);

	return <canvas ref={canvasRef} className="size-full" />;
}

function EffectItem({ effect }: { effect: EffectDefinition }) {
	const { t } = useI18n();
	const editor = useEditor();

	const selectedClips = useEditor((e) => clipEffectTargets({ editor: e, effect }).length);

	const handleAddToTimeline = useCallback(() => {
		// With clips selected the effect goes on them, as when it is dropped onto a clip.
		const targets = clipEffectTargets({ editor, effect });
		// One that needs a clip's own picture is no adjustment layer: without a clip, the person is told so.
		if (targets.length > 0 || effect.clipTypes) {
			void addEffectFromEditor({ editor, elements: targets, effectType: effect.type });
			return;
		}
		const currentTime = editor.playback.getCurrentTime();
		const element = buildEffectElement({
			effectType: effect.type,
			startTime: currentTime,
		});

		editor.timeline.insertElement({
			placement: { mode: "auto", trackType: "effect", ...(effect.type === ZOOM_EFFECT && { insertIndex: underTitles(editor.scenes.getActiveScene().tracks) }) },
			element,
		});
	}, [editor, effect]);

	const preview = <EffectPreviewCanvas effectType={effect.type} />;

	return (
		<DraggableItem
			name={t(effect.nameKey)}
			preview={preview}
			dragData={{
				id: effect.type,
				name: effect.name,
				type: "effect",
				effectType: effect.type,
				targetElementTypes: [...effectClipTypes(effect.type)],
				clipsOnly: effect.clipTypes !== undefined,
			}}
			onAddToTimeline={handleAddToTimeline}
			addLabel={selectedClips === 0 ? undefined
				: selectedClips === 1 ? t("properties.addEffectToSelected")
				: t("properties.addEffectToSelectedCount", { count: selectedClips })}
			aspectRatio={1}
			isRounded
			variant="card"
			containerClassName="w-full"
		/>
	);
}
