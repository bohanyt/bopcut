"use client";

import { useI18n } from "@/i18n/provider";
import { useRef } from "react";
import { atRest, buildGraphicParamPath, hasKeyframesForPath, resolveAnimationPathValueAtTime } from "@/animation";
import { setChannel } from "@/animation/keyframes";
import { useElementPlayhead } from "@/components/editor/panels/properties/hooks/use-element-playhead";
import {
	useKeyframedParamProperty,
	type KeyframedParamPropertyResult,
} from "@/components/editor/panels/properties/hooks/use-keyframed-param-property";
import { isVisible } from "@/components/editor/panels/properties/components/element-params-tab";
import type { ParamDefinition } from "@/params";
import { buildDefaultParamValues } from "@/params/registry";
import type { GraphicElement } from "@/timeline";
import { graphicsRegistry, registerDefaultGraphics } from "@/graphics";
import { useElementPreview } from "@/timeline/hooks/use-element-preview";
import { useEditor } from "@/editor/use-editor";
import {
	Section,
	SectionContent,
	SectionFields,
	SectionHeader,
	SectionTitle,
} from "@/components/section";
import { PropertyParamField } from "@/components/editor/panels/properties/components/property-param-field";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { HugeiconsIcon } from "@hugeicons/react";
import { MinusSignIcon, PlusSignIcon } from "@hugeicons/core-free-icons";
import { cn } from "@/utils/ui";

registerDefaultGraphics();

const DEFAULT_STROKE_WIDTH = 2;

/** What the shape's fields show of it: not where it is, so dragging it draws none of them again. */
const shownOf = (params: readonly ParamDefinition[]) => (element: GraphicElement) =>
	[element.startTime, element.duration, element.animations, ...params.map(({ key }) => element.params[key])];

export function GraphicTab({
	element,
	trackId,
}: {
	element: GraphicElement;
	trackId: string;
}) {
	const { t } = useI18n();
	const definition = graphicsRegistry.get(element.definitionId);
	const { renderElement } = useElementPreview({
		trackId,
		elementId: element.id,
		fallback: element,
		shows: shownOf(definition.params),
	});

	const liveElement = renderElement as GraphicElement;

	const values = { ...buildDefaultParamValues(definition.params), ...liveElement.params };
	const shapeParams = definition.params.filter((p) => p.group !== "stroke" && isVisible({ param: p, values }) && !(definition.id === "icon" && (p.key === "svg" || p.key === "iconName")));
	const hasStrokeParams = definition.params.some((p) => p.group === "stroke");

	return (
		<div className="flex flex-col">
			<Section collapsible sectionKey={`${element.id}:graphic`}>
				<SectionHeader>
					<SectionTitle>{t(definition.nameKey)}</SectionTitle>
				</SectionHeader>
				<SectionContent>
					<SectionFields>
						{shapeParams.map((param) => (
							<AnimatedGraphicParamField
								key={`${element.id}:${param.key}`}
								param={param}
								trackId={trackId}
								element={liveElement}
							/>
						))}
					</SectionFields>
				</SectionContent>
			</Section>
			{hasStrokeParams && <StrokeSection key={element.id} element={element} trackId={trackId} />}
		</div>
	);
}

function StrokeSection({
	element,
	trackId,
}: {
	element: GraphicElement;
	trackId: string;
}) {
	const { t } = useI18n();
	const editor = useEditor();
	const definition = graphicsRegistry.get(element.definitionId);
	const { renderElement } = useElementPreview({
		trackId,
		elementId: element.id,
		fallback: element,
		shows: shownOf(definition.params),
	});

	const liveElement = renderElement as GraphicElement;
	const strokeParams = definition.params.filter((p) => p.group === "stroke");
	const lastStrokeWidth = useRef(DEFAULT_STROKE_WIDTH);
	const widthPath = buildGraphicParamPath({ paramKey: "strokeWidth" });
	const isWidthKeyed = hasKeyframesForPath({ animations: element.animations, propertyPath: widthPath });
	const isStrokeEnabled = isWidthKeyed || Number(element.params.strokeWidth ?? 0) > 0;

	const toggleStroke = () => {
		if (isStrokeEnabled) {
			lastStrokeWidth.current = Number(element.params.strokeWidth) || DEFAULT_STROKE_WIDTH;
			editor.timeline.updateElements({
				updates: [
					{
						trackId,
						elementId: element.id,
						patch: {
							params: { ...element.params, strokeWidth: 0 },
							// Its keyframes would go on drawing it.
							...(isWidthKeyed && { animations: setChannel({ animations: element.animations, propertyPath: widthPath, channel: undefined }) }),
						},
					},
				],
			});
		} else {
			editor.timeline.updateElements({
				updates: [
					{
						trackId,
						elementId: element.id,
						patch: {
							params: {
								...element.params,
								strokeWidth: lastStrokeWidth.current,
							},
						},
					},
				],
			});
		}
	};

	return (
		<Section
			collapsible
			defaultOpen={isStrokeEnabled}
			sectionKey={`${element.id}:stroke`}
		>
			<SectionHeader
				trailing={
					<Tooltip>
						<TooltipTrigger asChild>
							<Button
								variant="ghost"
								size="icon"
								aria-label={t(isStrokeEnabled ? "properties.removeStroke" : "properties.addStroke")}
								onClick={(event) => {
									event.stopPropagation();
									toggleStroke();
								}}
							>
								<HugeiconsIcon
									icon={isStrokeEnabled ? MinusSignIcon : PlusSignIcon}
									strokeWidth={1}
								/>
							</Button>
						</TooltipTrigger>
						<TooltipContent>
							{t(isStrokeEnabled ? "properties.removeStroke" : "properties.addStroke")}
						</TooltipContent>
					</Tooltip>
				}
			>
				<SectionTitle>{t("properties.stroke")}</SectionTitle>
			</SectionHeader>
			<SectionContent
				className={cn(!isStrokeEnabled && "pointer-events-none opacity-50")}
			>
				<SectionFields>
					{strokeParams.map((param) => (
						<AnimatedGraphicParamField
							key={`${element.id}:${param.key}`}
							param={param}
							trackId={trackId}
							element={liveElement}
						/>
					))}
				</SectionFields>
			</SectionContent>
		</Section>
	);
}

function AnimatedGraphicParamField({
	param,
	trackId,
	element,
}: {
	key?: string;
	param: ParamDefinition;
	trackId: string;
	element: GraphicElement;
}) {
	const propertyPath = buildGraphicParamPath({ paramKey: param.key });
	const { localTime, isPlayheadWithinElementRange, getLocalTime } = useElementPlayhead({
		startTime: element.startTime,
		duration: element.duration,
		hasKeyframes: hasKeyframesForPath({ animations: element.animations, propertyPath }),
	});
	const resolvedValue = resolveAnimationPathValueAtTime({
		animations: atRest(element.animations),
		propertyPath,
		localTime,
		fallbackValue: element.params[param.key] ?? param.default,
	});
	const animatedParam: KeyframedParamPropertyResult = useKeyframedParamProperty(
		{
			param,
			trackId,
			elementId: element.id,
			animations: element.animations,
			localTime,
			getLocalTime,
			isPlayheadWithinElementRange,
			resolvedValue,
			buildBaseUpdates: ({ value }) => ({
				params: {
					...element.params,
					[param.key]: value,
				},
			}),
		},
	);

	return (
		<PropertyParamField
			param={param}
			value={resolvedValue}
			onPreview={animatedParam.onPreview}
			onCommit={animatedParam.onCommit}
			rule={{ element, trackId, paths: [propertyPath] }}
			keyframe={{
				isActive: animatedParam.isKeyframedAtTime,
				isDisabled: !isPlayheadWithinElementRange,
				onToggle: animatedParam.toggleKeyframe,
			}}
		/>
	);
}
