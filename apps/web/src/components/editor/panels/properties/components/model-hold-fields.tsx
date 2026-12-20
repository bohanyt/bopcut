"use client";

// The hold of a part that hangs from an arm: what the hand holds, where, how strongly and which way the
// elbow points (see model3d/hold). Shown under the part's own fields in the Parts section.
import { useRef } from "react";
import { toast } from "sonner";
import { atRest, getElementLocalTime } from "@/animation";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { EditorCore } from "@/core";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { MediaAsset } from "@/media/types";
import { modelSourceSeconds } from "@/model3d/animation-time";
import { loadedModelTools } from "@/model3d/graphics";
import { HOLD_NUMBERS, type HoldChannel, holdParamDefinition, holdParamKey } from "@/model3d/hold";
import { modelParamsAt } from "@/model3d/params-at-time";
import { model3dState } from "@/model3d/state";
import type { ParamValues } from "@/params";
import type { ImageElement } from "@/timeline";
import { mediaTime } from "@/wasm";
import { ElementParamField } from "./element-params-tab";

const NOTHING = "none";
/** A list item for a part: no name can be the one for nothing. */
const itemOf = (name: string) => `part:${name}`;

/** The model as it is at the playhead: its state and the time of its animation. */
function shownNow(editor: EditorCore, element: ImageElement) {
	const localTime = mediaTime({ ticks: getElementLocalTime({ timelineTime: editor.playback.getCurrentTime(), elementStartTime: element.startTime, elementDuration: element.duration }) });
	return {
		state: model3dState(modelParamsAt({ params: element.params, animations: atRest(element.animations), localTime })),
		time: modelSourceSeconds(localTime, element.trimStart),
	};
}

/** Says when the arm is too short at the playhead; looked at while the video stands still. */
function ReachNote({ element, mediaAsset, hand }: { element: ImageElement; mediaAsset: MediaAsset; hand: string }) {
	const { t } = useI18n();
	const last = useRef(false);
	const far = useEditor((editor) => {
		if (editor.playback.getIsPlaying()) return last.current;
		const tools = loadedModelTools();
		const model = tools?.cachedModel(mediaAsset.id, mediaAsset.file);
		return (last.current = !!tools && !!model && tools.handOutOfReach({ model, hand, ...shownNow(editor, element) }));
	});
	return far ? <p role="status" className="text-caution text-xs text-pretty" data-hold-far>{t("properties.holdFar")}</p> : null;
}

export function ModelHoldFields({ element, trackId, mediaAsset, hand }: { element: ImageElement; trackId: string; mediaAsset: MediaAsset; hand: string }) {
	const { t } = useI18n();
	const editor = useEditor();
	const tools = loadedModelTools();
	const model = tools?.cachedModel(mediaAsset.id, mediaAsset.file);
	const name = (channel: HoldChannel) => {
		const value = element.params[holdParamKey(hand, channel)];
		return typeof value === "string" ? value : "";
	};
	const object = name("object");
	const arm = { hand, forearm: name("forearm"), upperArm: name("upperArm") };
	const choices = model && tools?.holdChoices(model, arm);
	if (!tools || !model || !choices) return null;

	const set = (values: Partial<Record<HoldChannel, string | number>>, withoutKeys: readonly HoldChannel[] = []) => {
		const params: ParamValues = {};
		for (const [channel, value] of Object.entries(values)) params[holdParamKey(hand, channel as HoldChannel)] = value;
		const dropped = new Set(withoutKeys.map((channel) => holdParamKey(hand, channel)));
		const kept = Object.entries(element.animations ?? {}).filter(([path]) => !dropped.has(path));
		const animations = kept.length < Object.keys(element.animations ?? {}).length ? { animations: Object.fromEntries(kept) } : {};
		editor.timeline.updateElements({ updates: [{ trackId, elementId: element.id, patch: { params, ...animations } }] });
	};
	const take = (item: string) => {
		if (item === NOTHING) return set({ object: "" });
		const next = choices.objects.find((one) => itemOf(one) === item);
		if (!next || next === object) return;
		const [positionX, positionY, positionZ] = tools.gripPoint({ model, hold: { ...arm, object: next }, ...shownNow(editor, element) });
		set({ object: next, positionX, positionY, positionZ }, ["positionX", "positionY", "positionZ"]);
	};
	const toKeyframes = () => {
		const keyed = tools.holdAsKeys({ model, element, hand });
		if (!keyed) return;
		editor.timeline.updateElements({ updates: [{ trackId, elementId: element.id, patch: keyed }] });
		toast.success(t("properties.holdKeyed", { upperArm: choices.upperArm, forearm: choices.forearm }));
	};
	const armSelect = (channel: "forearm" | "upperArm", options: readonly string[]) => (
		<div className="flex flex-col gap-1.5">
			<Label>{t(holdParamDefinition(hand, channel).labelKey!)}</Label>
			<Select value={itemOf(choices[channel])} onValueChange={(item) => set({ [channel]: options.find((one) => itemOf(one) === item) ?? "" })}>
				<SelectTrigger className="w-full" aria-label={t(holdParamDefinition(hand, channel).labelKey!)}><SelectValue /></SelectTrigger>
				<SelectContent>{options.map((one) => <SelectItem key={one} value={itemOf(one)}>{one}</SelectItem>)}</SelectContent>
			</Select>
		</div>
	);
	// A part that is gone from the file, or that hangs from the arm chosen since, is still named.
	const objects = !object || choices.objects.includes(object) ? choices.objects : [object, ...choices.objects];

	return (
		<>
			<div className="flex flex-col gap-1.5" data-model-hold>
				<Label>{t("params.holdObject")}</Label>
				<Select value={object ? itemOf(object) : NOTHING} onValueChange={take}>
					<SelectTrigger className="w-full" aria-label={t("params.holdObject")}><SelectValue /></SelectTrigger>
					<SelectContent>
						<SelectItem value={NOTHING}>{t("properties.holdNothing")}</SelectItem>
						{objects.map((one) => <SelectItem key={one} value={itemOf(one)}>{one}</SelectItem>)}
					</SelectContent>
				</Select>
				{object
					? <ReachNote element={element} mediaAsset={mediaAsset} hand={hand} />
					: <p className="text-muted-foreground text-xs text-pretty">{t("properties.holdHint")}</p>}
			</div>
			{object && HOLD_NUMBERS.map((channel) => {
				const param = holdParamDefinition(hand, channel);
				return <ElementParamField key={`${element.id}:${param.key}`} element={element} trackId={trackId} param={param} baseValue={element.params[param.key] ?? param.default} />;
			})}
			{/* Most skeletons have the arm right above the hand; some have helper bones in between. */}
			{object && choices.above.length > 2 && armSelect("forearm", choices.above.slice(0, choices.above.indexOf(choices.upperArm)))}
			{object && choices.above.length > 2 && armSelect("upperArm", choices.above.slice(choices.above.indexOf(choices.forearm) + 1))}
			{object && (
				<div className="flex flex-col gap-1">
					<Button variant="outline" size="sm" className="self-start text-xs" onClick={toKeyframes} data-hold-keys>{t("rules.toKeyframes")}</Button>
					<p className="text-muted-foreground text-xs text-pretty">{t("rules.toKeyframesHint")}</p>
				</div>
			)}
		</>
	);
}
