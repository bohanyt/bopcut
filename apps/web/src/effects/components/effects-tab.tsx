"use client";

import { useI18n } from "@/i18n/provider";
import { useContext, useState } from "react";
import { InPropertiesList } from "@/components/editor/panels/properties/in-list";
import type { ParamDefinition, ParamValue, ParamValues } from "@/params";
import type { Effect } from "@/effects/types";
import type { EffectElement, TimelineElement, VisualElement } from "@/timeline";
import type { AnimationPath } from "@/animation/types";
import {
	buildEffectParamPath,
	buildGraphicParamPath,
	atRest,
	hasKeyframesForPath,
	resolveAnimationPathValueAtTime,
} from "@/animation";
import { useElementPlayhead } from "@/components/editor/panels/properties/hooks/use-element-playhead";
import { useKeyframedParamProperty } from "@/components/editor/panels/properties/hooks/use-keyframed-param-property";
import { TICKS_PER_SECOND } from "@/wasm";
import { effectsRegistry, runsFirst } from "@/effects";
import { GREEN_SCREEN_EFFECT } from "@/effects/definitions/green-screen";
import { KeyColorTools } from "@/effects/green-screen/pick-color";
import { CurvesField } from "@/effects/components/curves-field";
import { useEditor } from "@/editor/use-editor";
import { useElementPreview } from "@/timeline/hooks/use-element-preview";
import {
	Section,
	SectionContent,
	SectionHeader,
	SectionTitle,
	SectionFields,
} from "@/components/section";
import { PropertyParamField } from "@/components/editor/panels/properties/components/property-param-field";
import { Button } from "@/components/ui/button";
import { HugeiconsIcon } from "@hugeicons/react";
import {
	ArrowDown01Icon,
	ArrowUp01Icon,
	Delete02Icon,
	ViewIcon,
	ViewOffSlashIcon,
	MagicWand05Icon,
} from "@hugeicons/core-free-icons";
import { cn } from "@/utils/ui";
import { Separator } from "@/components/ui/separator";
import { useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";

export function StandaloneEffectTab({
	element,
	trackId,
}: {
	element: EffectElement;
	trackId: string;
}) {
	const { t } = useI18n();
	const { renderElement } = useElementPreview({
		trackId,
		elementId: element.id,
		fallback: element,
	});
	const live = renderElement as EffectElement;

	const effect: Effect = {
		id: element.id,
		type: element.effectType,
		params: element.params,
		enabled: true,
	};

	return (
		<div className="flex flex-col h-full">
			<div className="border-b px-3.5 h-11 shrink-0 flex items-center">
				<SectionTitle>{t("properties.effect")}</SectionTitle>
			</div>
			<EffectSection
				effect={effect}
				element={live}
				trackId={trackId}
				renderParams={live.params}
				// An adjustment layer's settings are its own params, keyframed like a graphic's.
				pathFor={(key) => buildGraphicParamPath({ paramKey: key })}
				baseUpdates={({ key, value }) => ({ params: { ...live.params, [key]: value } })}
			/>
		</div>
	);
}

export function ClipEffectsTab({
	element,
	trackId,
}: {
	element: VisualElement;
	trackId: string;
}) {
	const { t } = useI18n();
	// The dragged effect by id: an effect removed during the drag shifts the others' indexes.
	const [dragId, setDragId] = useState<string | null>(null);
	const [dropIndex, setDropIndex] = useState<number | null>(null);
	const editor = useEditor();
	const { renderElement } = useElementPreview({
		trackId,
		elementId: element.id,
		fallback: element,
	});
	const live = renderElement as VisualElement;

	const effects: Effect[] = element.effects ?? [];
	const draggedAt = dragId === null ? -1 : effects.findIndex((effect) => effect.id === dragId);
	const dragIndex = draggedAt === -1 ? null : draggedAt;

	const getRenderParams = ({ effectId }: { effectId: string }): ParamValues => {
		return (
			live.effects?.find((ef) => ef.id === effectId)?.params ??
			effects.find((ef) => ef.id === effectId)?.params ??
			{}
		);
	};

	/** The clip with one setting of one of its effects changed. */
	const withEffectParam =
		(effectId: string) =>
		({ key, value }: { key: string; value: ParamValue }): Partial<TimelineElement> => ({
			effects: (live.effects ?? []).map((existing) =>
				existing.id !== effectId
					? existing
					: { ...existing, params: { ...existing.params, [key]: value } },
			),
		});

	const handleDragStart = ({ index }: { index: number }) => setDragId(effects[index]?.id ?? null);

	const handleDragOver = ({
		event,
		index,
	}: {
		event: React.DragEvent;
		index: number;
	}) => {
		event.preventDefault();
		if (index !== dropIndex) setDropIndex(index);
	};

	const handleDrop = ({ toIndex }: { toIndex: number }) => {
		if (dragIndex !== null && dragIndex !== toIndex) {
			editor.timeline.reorderClipEffects({
				trackId,
				elementId: element.id,
				fromIndex: dragIndex,
				toIndex,
			});
		}
		setDragId(null);
		setDropIndex(null);
	};

	const handleDragEnd = () => {
		setDragId(null);
		setDropIndex(null);
	};

	/** Moves an effect one place: the buttons for it work without dragging (touch, keyboard). */
	const move = ({ fromIndex, toIndex }: { fromIndex: number; toIndex: number }) =>
		editor.timeline.reorderClipEffects({
			trackId,
			elementId: element.id,
			fromIndex,
			toIndex,
		});

	return (
		<div className="flex flex-col h-full">
			<div className="border-b px-3.5 h-11 shrink-0 flex items-center">
				<SectionTitle>{t("properties.effects")}</SectionTitle>
			</div>
			{effects.length === 0 ? (
				<EmptyView />
			) : (
				<ul className="flex flex-col">
					{effects.map((effect, index) => {
						const resolvedDragIndex = dragIndex ?? -1;
						const isDragging = dragIndex === index;
						const isDropTarget =
							dropIndex === index && dragIndex !== null && dragIndex !== index;
						const showTopDropIndicator =
							isDropTarget && index < resolvedDragIndex;
						const showBottomDropIndicator =
							isDropTarget && index > resolvedDragIndex;

						return (
							<li
								key={effect.id}
								draggable
								onDragStart={() => handleDragStart({ index })}
								onDragOver={(event) => handleDragOver({ event, index })}
								onDrop={() => handleDrop({ toIndex: index })}
								onDragEnd={handleDragEnd}
								className={cn(
									"group list-none",
									isDragging && "opacity-40",
									showTopDropIndicator && "border-t-2 border-primary",
									showBottomDropIndicator && "border-b-2 border-primary",
								)}
							>
								<EffectSection
									effect={effect}
									element={live}
									trackId={trackId}
									renderParams={getRenderParams({ effectId: effect.id })}
									pathFor={(key) => buildEffectParamPath({ effectId: effect.id, paramKey: key })}
									baseUpdates={withEffectParam(effect.id)}
									onToggle={() =>
										editor.timeline.toggleClipEffect({
											trackId,
											elementId: element.id,
											effectId: effect.id,
										})
									}
									onRemove={() =>
										editor.timeline.removeClipEffect({
											trackId,
											elementId: element.id,
											effectId: effect.id,
										})
									}
									move={
										effects.length > 1
											? {
													// An effect that runs before the others stays before them.
													up: index > 0 && runsFirst(effects[index - 1].type) === runsFirst(effect.type)
														? () => move({ fromIndex: index, toIndex: index - 1 })
														: undefined,
													down:
														index < effects.length - 1 && runsFirst(effects[index + 1].type) === runsFirst(effect.type)
															? () => move({ fromIndex: index, toIndex: index + 1 })
															: undefined,
												}
											: undefined
									}
								/>
							</li>
						);
					})}
				</ul>
			)}
		</div>
	);
}

function EmptyView() {
	const { t } = useI18n();
	const setActiveTab = useAssetsPanelStore((s) => s.setActiveTab);
	if (useContext(InPropertiesList)) {
		return (
			<div className="flex items-center justify-between gap-2 px-3.5 pb-3 text-sm" data-empty-part>
				<span className="text-muted-foreground">{t("properties.noEffects")}</span>
				<Button variant="outline" size="sm" onClick={() => setActiveTab("effects")}>{t("properties.openEffects")}</Button>
			</div>
		);
	}

	return (
		<div className="flex flex-col h-full items-center justify-center gap-4 text-center">
			<HugeiconsIcon
				icon={MagicWand05Icon}
				className="size-10 text-muted-foreground"
				strokeWidth={1}
			/>
			<div className="flex flex-col gap-2">
				<h3 className="font-medium text-foreground">{t("properties.noEffects")}</h3>
				<p className="text-muted-foreground text-sm text-balance max-w-44">
					{t("properties.addEffectsHint")}
				</p>
			</div>
			<Button
				variant="default"
				size="sm"
				onClick={() => setActiveTab("effects")}
			>
				{t("properties.openEffects")}
			</Button>
		</div>
	);
}

function EffectSection({
	effect,
	element,
	trackId,
	renderParams,
	pathFor,
	baseUpdates,
	onToggle,
	onRemove,
	move,
}: {
	effect: Effect;
	/** The clip or adjustment layer holding the effect, with any change being previewed. */
	element: TimelineElement;
	trackId: string;
	renderParams: ParamValues;
	/** Where a setting's keyframes live on the element. */
	pathFor: (key: string) => AnimationPath;
	/** The element change that sets a setting where it has no keyframes. */
	baseUpdates: (change: { key: string; value: ParamValue }) => Partial<TimelineElement>;
	onToggle?: () => void;
	onRemove?: () => void;
	/** Shown when the clip has more than one effect; a direction is missing at the end of the list. */
	move?: { up?: () => void; down?: () => void };
}) {
	const { t } = useI18n();
	const editor = useEditor();
	const definition = effectsRegistry.get(effect.type);
	const curves = definition.params.filter((param) => param.type === "curve");

	return (
		<Section
			sectionKey={onToggle ? `clip-effect:${effect.id}` : undefined}
			showTopBorder={false}
		>
			<SectionHeader
				className={cn(onToggle && "cursor-move")}
				trailing={
					onToggle && (
						<div className="flex items-center gap-1">
							{move && (
								<>
									<Button
										variant="ghost"
										size="icon"
										aria-label={t("properties.moveEffectUp", { name: t(definition.nameKey) })}
										disabled={!move.up}
										onClick={move.up}
									>
										<HugeiconsIcon icon={ArrowUp01Icon} />
									</Button>
									<Button
										variant="ghost"
										size="icon"
										aria-label={t("properties.moveEffectDown", { name: t(definition.nameKey) })}
										disabled={!move.down}
										onClick={move.down}
									>
										<HugeiconsIcon icon={ArrowDown01Icon} />
									</Button>
								</>
							)}
							<Button
								variant={effect.enabled ? "secondary" : "ghost"}
								size="icon"
								aria-label={t("properties.toggleEffect", { name: t(definition.nameKey) })}
								onClick={onToggle}
							>
								<HugeiconsIcon
									icon={effect.enabled ? ViewIcon : ViewOffSlashIcon}
								/>
							</Button>
							<Button
								variant="ghost"
								size="icon"
								aria-label={t("properties.removeEffect", { name: t(definition.nameKey) })}
								onClick={onRemove}
							>
								<HugeiconsIcon icon={Delete02Icon} />
							</Button>
						</div>
					)
				}
			>
				<SectionTitle
					className={cn(onToggle && !effect.enabled && "text-muted-foreground")}
				>
					{t(definition.nameKey)}
				</SectionTitle>
			</SectionHeader>
			<SectionContent
				className={cn("p-0", onToggle && !effect.enabled && "opacity-50")}
			>
				<SectionFields>
					{/* Curves are read together: one graph for all of them instead of a field for each. */}
					{curves.length > 0 && (
						<div className="flex flex-col gap-3.5">
							<div className="px-4">
								<CurvesField
									key={effect.id}
									curves={curves.map((param) => ({
										key: param.key,
										label: t(param.labelKey),
										saved: String(effect.params[param.key] ?? param.default),
										live: String(renderParams[param.key] ?? param.default),
									}))}
									onPreview={(key, value) =>
										editor.timeline.previewElements({
											updates: [{ trackId, elementId: element.id, updates: baseUpdates({ key, value }) }],
										})
									}
									onCommit={() => editor.timeline.commitPreview()}
								/>
							</div>
							<Separator />
						</div>
					)}
					{definition.params.filter((param) => param.type !== "curve").map((param) => (
						<div key={`${effect.id}:${param.key}`} className="flex flex-col gap-3.5">
							<div className="flex flex-col gap-2 px-4">
								<EffectParamField
									element={element}
									trackId={trackId}
									param={param}
									propertyPath={pathFor(param.key)}
									baseValue={renderParams[param.key] ?? param.default}
									buildBaseUpdates={(value) => baseUpdates({ key: param.key, value })}
								/>
								{onToggle && effect.type === GREEN_SCREEN_EFFECT && param.key === "color" && (
									<KeyColorTools clip={{ trackId, elementId: element.id }} effectId={effect.id} color={String(renderParams.color ?? param.default)} />
								)}
							</div>
							<Separator />
						</div>
					))}
					{definition.hintKey && <p className="text-muted-foreground px-4 text-xs">{t(definition.hintKey)}</p>}
				</SectionFields>
			</SectionContent>
		</Section>
	);
}

/** One setting of an effect, with a keyframe button like a clip's other settings. */
function EffectParamField({
	element,
	trackId,
	param,
	propertyPath,
	baseValue,
	buildBaseUpdates,
}: {
	element: TimelineElement;
	trackId: string;
	param: ParamDefinition;
	propertyPath: AnimationPath;
	baseValue: ParamValue;
	buildBaseUpdates: (value: ParamValue) => Partial<TimelineElement>;
}) {
	const { localTime, isPlayheadWithinElementRange, getLocalTime } = useElementPlayhead({
		startTime: element.startTime,
		duration: element.duration,
		hasKeyframes: hasKeyframesForPath({ animations: element.animations, propertyPath }),
		keyframable: param.keyframable,
	});
	const resolvedValue = resolveAnimationPathValueAtTime({
		animations: atRest(element.animations),
		propertyPath,
		localTime,
		fallbackValue: baseValue,
	});
	const animated = useKeyframedParamProperty({
		param,
		trackId,
		elementId: element.id,
		animations: element.animations,
		propertyPath,
		localTime,
		getLocalTime,
		isPlayheadWithinElementRange,
		resolvedValue,
		buildBaseUpdates: ({ value }) => buildBaseUpdates(value),
	});

	return (
		<PropertyParamField
			param={param}
			value={resolvedValue}
			clipSeconds={element.duration / TICKS_PER_SECOND}
			onPreview={animated.onPreview}
			onCommit={animated.onCommit}
			rule={{ element, trackId, paths: [propertyPath] }}
			keyframe={
				param.keyframable === false
					? undefined
					: {
							isActive: animated.isKeyframedAtTime,
							isDisabled: !isPlayheadWithinElementRange,
							onToggle: animated.toggleKeyframe,
						}
			}
		/>
	);
}
