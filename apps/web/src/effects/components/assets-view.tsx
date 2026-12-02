"use client";

import { useI18n } from "@/i18n/provider";
import { useEffect, useRef, useCallback } from "react";
import { PanelView } from "@/components/editor/panels/assets/views/base-panel";
import { DraggableItem } from "@/components/editor/panels/assets/draggable-item";
import { effectsRegistry, EFFECT_TARGET_ELEMENT_TYPES } from "@/effects";
import { effectPreviewService } from "@/services/renderer/effect-preview";
import { useEditor } from "@/editor/use-editor";
import { buildEffectElement, isVisualElement } from "@/timeline/element-utils";
import type { EffectDefinition } from "@/effects/types";
import type { EditorCore } from "@/core";

/** Selected clips that can take a clip effect. */
function clipEffectTargets({ editor }: { editor: EditorCore }) {
	return editor.timeline
		.getElementsWithTracks({ elements: editor.selection.getSelectedElements() })
		.filter(({ element }) => isVisualElement(element))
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

	const selectedClips = useEditor((e) => clipEffectTargets({ editor: e }).length);

	const handleAddToTimeline = useCallback(() => {
		// With clips selected the effect goes on them, as when it is dropped onto a clip.
		const targets = clipEffectTargets({ editor });
		if (targets.length > 0) {
			editor.timeline.addClipEffects({ elements: targets, effectType: effect.type });
			return;
		}
		const currentTime = editor.playback.getCurrentTime();
		const element = buildEffectElement({
			effectType: effect.type,
			startTime: currentTime,
		});

		editor.timeline.insertElement({
			placement: { mode: "auto", trackType: "effect" },
			element,
		});
	}, [editor, effect.type]);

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
				targetElementTypes: EFFECT_TARGET_ELEMENT_TYPES,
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
