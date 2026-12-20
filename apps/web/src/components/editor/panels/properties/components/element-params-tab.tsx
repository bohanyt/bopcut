"use client";

import { atRest, hasKeyframesForPath, resolveAnimationPathValueAtTime } from "@/animation";
import { FieldPair, Section, SectionContent, SectionFields, SectionHeader, SectionTitle } from "@/components/section";
import { useI18n } from "@/i18n/provider";
import type { StaticMessageKey } from "@/i18n/translate";
import { useElementPlayhead } from "@/components/editor/panels/properties/hooks/use-element-playhead";
import { useKeyframedParamProperty } from "@/components/editor/panels/properties/hooks/use-keyframed-param-property";
import { liveParamValue } from "@/components/editor/panels/properties/live-param-value";
import { PropertyParamField } from "@/components/editor/panels/properties/components/property-param-field";
import type { ParamDefinition, ParamValue, ParamValues } from "@/params";
import { shiftAllKeys } from "@/preview/transform-gesture";
import { type OutlineLayer, outlineWidthKeys } from "@/text/outline-unit";
import type { ReactNode } from "react";
import { FrameAlignButtons } from "./frame-align";
import { FlipButtons } from "./flip-buttons";
import { OutlineWidthField } from "./outline-width-field";
import { ScaleFields } from "./scale-fields";
import {
	getElementParams,
	readElementParamValue,
	writeElementParamValue,
	type ElementParamDefinition,
} from "@/params/registry";
import type { TimelineElement } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";

/**
 * One setting, two side by side (X and Y), a scale's X and Y as one size (`ScaleFields`), or a position's X
 * and Y with buttons that line the clip up with the frame (`FrameAlignButtons`), or the width of one ring of a
 * text's outline, in em or in pixels (`OutlineWidthField`).
 */
export type ParamRow =
	| string
	| readonly [string, string]
	| { readonly scale: readonly [string, string] }
	| { readonly position: readonly [string, string] }
	| { readonly outline: OutlineLayer };

/** The settings a row shows. */
export const rowKeys = (row: ParamRow): string[] =>
	typeof row === "string" ? [row] : "scale" in row ? [...row.scale] : "position" in row ? [...row.position]
		: "outline" in row ? Object.values(outlineWidthKeys(row.outline)) : [...row];

/**
 * Settings shown together. A titled group is a section that can fold, folded by default while its
 * feature is off (`closedWhen`), so a panel shows what applies first.
 */
export type ParamGroup = {
	titleKey?: StaticMessageKey;
	rows: readonly ParamRow[];
	closedWhen?: (values: ParamValues) => boolean;
};

export function ElementParamsTab({
	element,
	trackId,
	paramKeys,
	groups,
	extraParams = [],
	sectionKey,
}: {
	element: TimelineElement;
	trackId: string;
	paramKeys?: readonly string[];
	/** The settings in groups and rows; without it, `paramKeys` (or all) one per row. */
	groups?: readonly ParamGroup[];
	/** Settings the clip has only where it is (its place in a 3D scene), next to those of its kind. */
	extraParams?: readonly ElementParamDefinition[];
	sectionKey: string;
}) {
	const { t } = useI18n();
	const keys = groups ? groups.flatMap((group) => group.rows.flatMap(rowKeys)) : paramKeys;
	const every = [...getElementParams({ element }), ...extraParams];
	const params = every.filter((param) => !keys || keys.includes(param.key));
	// A setting may depend on one that is shown elsewhere.
	const baseValues = buildValues({ element, params: every });
	const shown = new Map(
		params.filter((param) => isVisible({ param, values: baseValues })).map((param) => [param.key, param]),
	);
	const field = (param: ElementParamDefinition) => (
		<ElementParamField
			key={`${element.id}:${param.key}`}
			element={element}
			trackId={trackId}
			param={param}
			baseValue={baseValues[param.key] ?? param.default}
		/>
	);
	const rows = (list: readonly ParamRow[]) => list.flatMap((row) => {
		const present = rowKeys(row).flatMap((key) => {
			const param = shown.get(key);
			return param ? [param] : [];
		});
		if (present.length === 0) return [];
		if (typeof row !== "string" && "outline" in row && present.length === 2 && element.type === "text") {
			const [em, px] = present;
			return [<OutlineWidthField key={`${element.id}:outline:${row.outline}`} element={element} trackId={trackId} layer={row.outline} params={{ em, px }} />];
		}
		if (typeof row !== "string" && "scale" in row && present.length === 2) {
			const [x, y] = present;
			return [
				<ScaleFields
					key={`${element.id}:scale`}
					element={element}
					trackId={trackId}
					xParam={x}
					yParam={y}
					baseX={Number(baseValues[x.key] ?? x.default)}
					baseY={Number(baseValues[y.key] ?? y.default)}
				/>,
				<FlipButtons key={`${element.id}:flip`} element={element} trackId={trackId} />,
			];
		}
		if (present.length === 1) return [field(present[0])];
		const pair = <FieldPair key={present.map((param) => param.key).join("+")}>{present.map(field)}</FieldPair>;
		if (typeof row !== "string" && "position" in row && present.length === 2) {
			const [x, y] = present;
			return [
				pair,
				<FrameAlignButtons
					key={`${element.id}:align`}
					element={element}
					trackId={trackId}
					xParam={x}
					yParam={y}
					baseX={Number(baseValues[x.key] ?? x.default)}
					baseY={Number(baseValues[y.key] ?? y.default)}
				/>,
			];
		}
		return [pair];
	});

	if (!groups) {
		return (
			<Section sectionKey={`${element.id}:${sectionKey}`}>
				<SectionContent className="pt-4">
					<SectionFields>{[...shown.values()].map(field)}</SectionFields>
				</SectionContent>
			</Section>
		);
	}
	return (
		<>
			{groups.map((group, index) => {
				const content = rows(group.rows);
				if (content.length === 0) return null;
				const key = `${element.id}:${sectionKey}:${group.titleKey ?? index}`;
				return group.titleKey ? (
					<Section key={key} sectionKey={key} collapsible defaultOpen={!group.closedWhen?.(baseValues)} className="border-t">
						<SectionHeader>
							<SectionTitle>{t(group.titleKey)}</SectionTitle>
						</SectionHeader>
						<SectionContent>
							<SectionFields>{content}</SectionFields>
						</SectionContent>
					</Section>
				) : (
					<Section key={key} sectionKey={key}>
						<SectionContent className="pt-4">
							<SectionFields>{content}</SectionFields>
						</SectionContent>
					</Section>
				);
			})}
		</>
	);
}

export function ElementParamField({
	element,
	trackId,
	param,
	baseValue,
	shown,
	suffix,
	afterLabel,
	name,
	alsoSet,
}: {
	element: TimelineElement;
	trackId: string;
	param: ElementParamDefinition;
	baseValue: ParamValue;
	/** How the field shows the setting (in percent, with a slider), when not as stored. */
	shown?: ParamDefinition;
	suffix?: string;
	afterLabel?: ReactNode;
	/** The field's name, when it is not the setting's. */
	name?: string;
	/** Other settings a change of this one sets too. */
	alsoSet?: ParamValues;
}) {
	const keyed = hasKeyframesForPath({ animations: element.animations, propertyPath: param.key });
	const { localTime, isPlayheadWithinElementRange, getLocalTime } = useElementPlayhead({
		startTime: element.startTime,
		duration: element.duration,
		hasKeyframes: keyed,
		keyframable: param.keyframable,
	});
	const resolvedValue = resolveAnimationPathValueAtTime({
		animations: atRest(element.animations),
		propertyPath: param.key,
		localTime,
		fallbackValue: baseValue,
	});
	const animatedParam = useKeyframedParamProperty({
		param,
		trackId,
		elementId: element.id,
		animations: element.animations,
		propertyPath: param.key,
		localTime,
		getLocalTime,
		isPlayheadWithinElementRange,
		resolvedValue,
		buildBaseUpdates: ({ value }) => ({
			...writeElementParamValue({ element, param, value }),
			...(alsoSet && { params: { ...element.params, [param.key]: value, ...alsoSet } }),
			// How far a size wiggles or sways grows with it, as when it is dragged in the preview.
			...(param.key.startsWith("transform.scale") && !keyed && {
				animations: shiftAllKeys({ animations: element.animations, propertyPath: param.key, from: Number(resolvedValue), to: Number(value) }),
			}),
		}),
	});

	return (
		<PropertyParamField
			param={shown ?? param}
			value={resolvedValue}
			live={(editor) => liveParamValue({ editor, element, trackId, param, localTime })}
			clipSeconds={element.duration / TICKS_PER_SECOND}
			suffix={suffix}
			afterLabel={afterLabel}
			name={name}
			onPreview={animatedParam.onPreview}
			onCommit={animatedParam.onCommit}
			rule={{ element, trackId, paths: [param.key] }}
			keyframe={
				param.keyframable === false
					? undefined
					: {
							isActive: animatedParam.isKeyframedAtTime,
							isDisabled: !isPlayheadWithinElementRange,
							onToggle: animatedParam.toggleKeyframe,
						}
			}
		/>
	);
}

function buildValues({
	element,
	params,
}: {
	element: TimelineElement;
	params: readonly ElementParamDefinition[];
}): ParamValues {
	const values: ParamValues = {};
	for (const param of params) {
		const value = readElementParamValue({ element, param });
		if (value !== null) {
			values[param.key] = value;
		}
	}
	return values;
}

/** Whether a setting applies, given the settings it depends on. */
export function isVisible({
	param,
	values,
}: {
	param: ParamDefinition;
	values: ParamValues;
}): boolean {
	return (param.dependencies ?? []).every((dependency) =>
		"notEquals" in dependency
			? !areParamValuesEqual({ left: values[dependency.param], right: dependency.notEquals })
			: areParamValuesEqual({ left: values[dependency.param], right: dependency.equals }),
	);
}

function areParamValuesEqual({
	left,
	right,
}: {
	left: ParamValue | undefined;
	right: ParamValue;
}): boolean {
	return left === right;
}
