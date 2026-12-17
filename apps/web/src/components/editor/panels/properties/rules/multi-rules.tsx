"use client";

import { useState } from "react";
import type { PropertyRule } from "@/animation/types";
import { standsAlone } from "@/animation/rules";
import { pickClip, stopClipPick, useClipPick } from "@/attach/pick";
import { SectionField } from "@/components/section";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useEditor } from "@/editor/use-editor";
import { useIsMobile } from "@/hooks/use-mobile";
import { useI18n } from "@/i18n/provider";
import type { NumberParamDefinition } from "@/params";
import type { ElementRef, TimelineElement } from "@/timeline";
import { isLockedElement } from "@/timeline/lock";
import { is3dScene } from "@/timeline/scene3d";
import { isTransitionPart } from "@/timeline/transition-link";
import type { ElementUpdate } from "@/timeline/update-pipeline";
import { PropertyParamField } from "../components/property-param-field";
import { getPropertiesConfig } from "../registry";
import { amountParam, amountSuffix, PAST, PER_SECOND, RULE_KINDS, type RuleKind, SECONDS, SETTLE, startOf } from "./rule-settings";
import { FollowTargets } from "./follow-controls";
import { startFollowPick } from "./follow-actions";
import { chosenInstead } from "./follow-several";
import { FollowTogether } from "./follow-several-controls";
import { anotherForAll, type Clip, firstProperty, followersOf, nobodyCan, on, otherForAll, otherOfAll, settingForAll, severalRules, type SharedProperty, sharedProperties, sharedSetting } from "./several";

const keyOf = ({ paths }: SharedProperty) => paths.join("+");

/**
 * *Moves by itself* for several selected clips: a property all of them have, and the movement they get, each
 * change as one Undo step. Locked clips keep theirs and are counted.
 */
export function MultiRulesSection({ refs }: { refs: readonly ElementRef[] }) {
	const editor = useEditor();
	const selected = editor.timeline.getElementsWithTracks({ elements: [...refs] }).filter(({ element }) => !isTransitionPart(element));
	const clips = selected.filter(({ track, element }) => !isLockedElement(track, element)).map(({ track, element }) => ({ trackId: track.id, element }));
	if (clips.length < 2) return null;
	const mediaAssets = editor.media.getAssets();
	const in3dScene = is3dScene(editor.scenes.getActiveSceneOrNull());
	const partsOf = (element: TimelineElement) => new Set(getPropertiesConfig({ element, mediaAssets, in3dScene }).tabs.map(({ id }) => id));
	const properties = sharedProperties(clips, partsOf, in3dScene);
	return properties.length === 0 ? null : <SeveralClips clips={clips} properties={properties} locked={selected.length - clips.length} />;
}

/** The section itself. Mounted anew for another selection, so it opens with what those clips do. */
export function SeveralClips({ clips, properties, locked }: { clips: readonly Clip[]; properties: readonly SharedProperty[]; locked: number }) {
	const { t } = useI18n();
	const editor = useEditor();
	const frameHeight = useEditor((e) => e.project.getCanvasSizeOrNull()?.height ?? 1080);
	const [picked, setPicked] = useState(() => firstProperty(clips, properties));
	/** The movement chosen last, and how many clips could not have it. */
	const [leftOut, setLeftOut] = useState<{ kind: RuleKind | "none"; count: number }>({ kind: "none", count: 0 });
	const [said, setSaid] = useState("");
	/** How many keyframes of their own the clips had before they followed one. */
	const [replaced, setReplaced] = useState(0);
	const phone = useIsMobile();
	const property = properties.find((candidate) => picked && keyOf(candidate) === keyOf(picked)) ?? properties[0];
	const pickKey = property && `several ${keyOf(property)}`;
	const picking = useClipPick(({ waiting }) => (waiting && waiting.property === pickKey ? waiting.hint : null));
	if (!property || !pickKey) return null;

	const [path] = property.paths;
	const name = t(property.labelKey);
	const { kind, rules, still } = severalRules(clips, property);
	const [rule] = rules;
	const other = kind === "none" || kind === "follow" || kind === "mixed" ? undefined : otherOfAll(clips, property);
	const save = (updates: ElementUpdate[]) => { if (updates.length > 0) editor.timeline.updateElements({ updates }); };
	const followers = kind === "follow" ? followersOf(clips, property) : undefined;
	const pick = () => {
		startFollowPick(editor, { refs: clips.map(({ trackId, element }) => ({ trackId, elementId: element.id })), paths: property.paths, name, shown: property.shown, suffix: property.suffix }, { key: pickKey, phone, done: setReplaced });
		if (phone) setSaid(t("follow.pickHintPhone"));
	};

	const choose = (next: RuleKind | "none" | "follow") => {
		if (picking) stopClipPick();
		if (next === "follow") {
			setLeftOut({ kind: "none", count: 0 });
			if (kind !== "follow") pick();
			return;
		}
		const chosen = chosenInstead({ tracks: editor.scenes.getActiveScene().tracks, time: editor.playback.getCurrentTime(), clips, property, kind: next, frameHeight });
		save(chosen.updates);
		setLeftOut({ kind: next, count: chosen.leftOut });
		setSaid(next === "none" ? t("rules.nowOff", { property: name }) : t("rules.nowOn", { property: name, rule: t(`rules.${next}`) }));
	};
	/** A setting as it is dragged or typed; committed as one Undo step. */
	const change = (fields: Partial<PropertyRule>) => editor.timeline.previewElements({
		updates: settingForAll(clips, property, fields).map(({ trackId, elementId, patch }) => ({ trackId, elementId, updates: patch })),
	});
	const commit = () => editor.timeline.commitPreview();
	const mixed = <span className="text-muted-foreground text-xs">{t("properties.animationMixed")}</span>;
	const field = (param: NumberParamDefinition, unit: string | undefined, setting: string) => {
		const { value, differs } = sharedSetting<number>(rules, setting);
		return <PropertyParamField key={param.key} param={param} value={value} suffix={unit} afterLabel={differs ? mixed : undefined} onPreview={(next) => change({ [setting]: Number(next) })} onCommit={commit} />;
	};
	const seconds = t("rules.secondsUnit");
	const mode = sharedSetting<string>(rules, "mode");
	const title = t("rules.titleMany", { count: clips.length });
	const missing = kind === "mixed" && rules.some((own) => own.kind === leftOut.kind) ? leftOut.count : still;
	return (
		<div role="group" aria-label={title} className="flex flex-col gap-3 px-4 pt-4" data-multi-rules={kind}>
			<span className="text-muted-foreground text-xs">{title}</span>
			<SectionField label={t("rules.property")}>
				<Select
					value={keyOf(property)}
					onValueChange={(key) => {
						if (picking) stopClipPick();
						setPicked(properties.find((candidate) => keyOf(candidate) === key));
						setReplaced(0);
						setLeftOut({ kind: "none", count: 0 });
					}}
				>
					<SelectTrigger className="w-full" aria-label={t("rules.property")}><SelectValue /></SelectTrigger>
					<SelectContent>
						{properties.map((candidate) => <SelectItem key={keyOf(candidate)} value={keyOf(candidate)}>{t(candidate.labelKey)}</SelectItem>)}
					</SelectContent>
				</Select>
			</SectionField>
			<SectionField label={t("rules.movement")}>
				<Select value={picking ? "follow" : kind === "mixed" ? "" : kind} onValueChange={(next) => choose(next as RuleKind | "none" | "follow")}>
					<SelectTrigger className="w-full" aria-label={t("rules.movement")}><SelectValue placeholder={t("properties.animationMixed")} /></SelectTrigger>
					<SelectContent>
						<SelectItem value="none">{t("rules.none")}</SelectItem>
						{RULE_KINDS.map((candidate) => {
							const isOff = candidate !== kind && nobodyCan(clips, property, candidate);
							return (
								<SelectItem key={candidate} value={candidate} disabled={isOff}>
									{t(`rules.${candidate}`)}
									{isOff && <span className="text-muted-foreground block text-xs text-pretty">{t("rules.noMovement", { rule: t(`rules.${candidate}`), property: name })}</span>}
								</SelectItem>
							);
						})}
						<SelectItem value="follow">{t("rules.follow")}</SelectItem>
					</SelectContent>
				</Select>
			</SectionField>
			{(picking || followers) && <p className="text-muted-foreground text-xs text-pretty">{t("rules.followHint")}</p>}
			{picking && <FollowTargets all={clips.map((clip) => on(clip, property))} hint={t(picking)} onPick={pickClip} />}
			{followers && !picking && <FollowTogether clips={clips} followers={followers} property={property} replaced={replaced} onAnotherClip={pick} />}
			{missing > 0 && <p className="text-muted-foreground text-xs text-pretty">{t("rules.leftOutStill", { count: missing })}</p>}
			{rule && !picking && kind !== "none" && kind !== "follow" && kind !== "mixed" && (
				<>
					<p className="text-muted-foreground text-xs text-pretty">{t(`rules.${kind}Hint`)}</p>
					{standsAlone(rule) && field(amountParam({ shown: property.shown, start: startOf(on(clips[0], property), frameHeight) }), amountSuffix(path, property.suffix), "amount")}
					{kind === "sway" && field(SECONDS, seconds, "seconds")}
					{kind === "wiggle" && field(PER_SECOND, undefined, "perSecond")}
					{kind === "wiggle" && <Button variant="outline" size="sm" className="self-start text-xs" onClick={() => save(anotherForAll(clips, property))}>{t("rules.again")}</Button>}
					{kind === "spring" && field(PAST, "%", "past")}
					{kind === "spring" && field(SETTLE, seconds, "settle")}
					{kind === "loop" && (
						<ToggleGroup
							type="single"
							size="sm"
							value={mode.differs ? "" : mode.value}
							aria-label={t("rules.loop")}
							onValueChange={(next) => { if (next) save(settingForAll(clips, property, { mode: next as "repeat" | "mirror" })); }}
							className="flex-wrap justify-start"
						>
							<ToggleGroupItem value="repeat" className="border px-2 text-xs">{t("rules.startOver")}</ToggleGroupItem>
							<ToggleGroupItem value="mirror" className="border px-2 text-xs">{t("rules.backAndForth")}</ToggleGroupItem>
						</ToggleGroup>
					)}
					{other && (
						<div className="flex items-center justify-between gap-2 text-xs">
							<span aria-hidden="true">{t("rules.sameFor", { property: t(other.labelKey) })}</span>
							<Switch aria-label={t("rules.sameFor", { property: t(other.labelKey) })} checked={other.together} onCheckedChange={(isOn) => save(otherForAll(clips, property, isOn))} />
						</div>
					)}
				</>
			)}
			{locked > 0 && <p className="text-muted-foreground text-xs">{t("rules.leftOutLocked", { count: locked })}</p>}
			<span role="status" className="sr-only">{said}</span>
		</div>
	);
}
