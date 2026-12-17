"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { atRest, resolveAnimationPathValueAtTime, upsertPathKeyframe } from "@/animation";
import { getRule, setRule } from "@/animation/rule-edits";
import { standsAlone } from "@/animation/rules";
import type { AnimationPath, ElementAnimations, PropertyRule } from "@/animation/types";
import { valueCurveOf } from "@/animation/value-curve";
import { SECTION_OPENS_MS, useRevealSection } from "@/components/section";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { NumberParamDefinition, ParamDefinition } from "@/params";
import type { TimelineElement } from "@/timeline";
import { resolveAnimationTarget } from "@/timeline/animation-targets";
import { cn } from "@/utils/ui";
import { PropertyParamField, shownNumberParam } from "../components/property-param-field";
import { useElementPlayhead } from "../hooks/use-element-playhead";
import { useRulesPanelStore } from "../stores/rules-panel-store";
import { MovementView } from "./movement-view";
import {
	amountParam, amountSuffix, anySeed, asKeyframes, canHaveRule, endsElsewhere, firstRule, isRuleKind, keysOf, partnerOf, PAST, PER_SECOND,
	refusalOf, RULE_KINDS, type RuleKind, ruleNote, sameRule, SECONDS, SETTLE, startAmount, withRule,
} from "./rule-settings";
import { RuleSign } from "./rule-sign";

/** The property of a clip that a field sets; a size has both its sides, which go as one. */
export interface RuleOf {
	element: TimelineElement;
	trackId: string;
	paths: readonly [AnimationPath, ...AnimationPath[]];
}

/** How long a panel that was asked for waits for its property to show (its tab opens first). */
const WAITS_MS = 2000;

const keyOf = ({ element, paths }: RuleOf) => `${element.id}:${paths.join("+")}`;
const panelId = (key: string) => `rules:${key}`;
const ruleIn = ({ element, paths }: RuleOf): PropertyRule | undefined => paths.map((propertyPath) => getRule({ animations: element.animations, propertyPath })).find(Boolean);

/** The small wave next to the keyframe button: it says whether the property moves by itself, and how. */
export function RuleButton({ of, name, param }: { of: RuleOf; name: string; param: ParamDefinition }) {
	const { t } = useI18n();
	const key = keyOf(of);
	const open = useRulesPanelStore((state) => state.open === key);
	const toggle = useRulesPanelStore((state) => state.toggle);
	const wanted = useRulesPanelStore(({ wanted: property }) => (property?.elementId === of.element.id && of.paths.includes(property.path) ? property.at : null));
	const reveal = useRevealSection();
	const openWanted = useEffectEvent(() => {
		if (wanted === null) return;
		const { show } = useRulesPanelStore.getState();
		useRulesPanelStore.setState({ wanted: null });
		if (Date.now() - wanted > WAITS_MS) return;
		if (reveal()) setTimeout(() => show(key), SECTION_OPENS_MS);
		else show(key);
	});
	useEffect(() => openWanted(), [wanted]);
	if (!canHaveRule(param, of.element.animations, of.paths[0])) return null;
	const rule = ruleIn(of);
	const kind = rule && isRuleKind(rule.kind) ? rule.kind : undefined;
	const title = kind ? t("rules.buttonOn", { property: name, rule: t(`rules.${kind}`) }) : t("rules.button", { property: name });
	const asleep = ruleNote(rule, keysOf(of.element.animations, of.paths[0]), of.element.duration) === "rules.waiting";
	return (
		<Button
			variant="text"
			aria-expanded={open}
			aria-controls={panelId(key)}
			aria-label={title}
			title={title}
			data-rules-button={kind ?? "none"}
			onClick={() => toggle(key)}
			className="relative mb-0.5 [&_svg]:size-3.5"
		>
			<RuleSign kind={kind ?? "sway"} className={rule ? "text-primary" : cn("text-muted-foreground", !open && "opacity-70")} />
			{asleep && <span aria-hidden="true" className="bg-primary absolute -top-0.5 -right-0.5 size-1 rounded-full" />}
		</Button>
	);
}

/** The panel of *Moves by itself*, under the property's row, while it is open. */
export function RulePanel({ of, name, shown, suffix }: { of: RuleOf; name: string; shown: ParamDefinition; suffix?: string }) {
	const key = keyOf(of);
	const open = useRulesPanelStore((state) => state.open === key);
	return open && canHaveRule(shown, of.element.animations, of.paths[0]) ? <OpenPanel of={of} name={name} shown={shown} suffix={suffix} /> : null;
}

function OpenPanel({ of, name, shown, suffix }: { of: RuleOf; name: string; shown: ParamDefinition; suffix?: string }) {
	const { t } = useI18n();
	const editor = useEditor();
	const { element, trackId, paths } = of;
	const [path] = paths;
	const key = keyOf(of);
	const toggle = useRulesPanelStore((state) => state.toggle);
	const settle = useRulesPanelStore((state) => state.settle);
	const fresh = useRulesPanelStore((state) => state.fresh);
	const frameHeight = useEditor((e) => e.project.getCanvasSizeOrNull()?.height ?? 1080);
	const panel = useRef<HTMLDivElement>(null);
	/** A movement that needs keyframes, chosen while there are none. */
	const [asked, setAsked] = useState<RuleKind | null>(null);
	const [said, setSaid] = useState("");
	const { isPlayheadWithinElementRange, getLocalTime } = useElementPlayhead({ startTime: element.startTime, duration: element.duration, hasKeyframes: false });

	useEffect(() => {
		if (!fresh) return;
		settle();
		panel.current?.querySelector<HTMLElement>("[data-state=on]")?.focus({ preventScroll: true });
		panel.current?.scrollIntoView?.({ block: "nearest" });
	}, [fresh, settle]);

	const { animations } = element;
	const rule = ruleIn(of);
	const keys = keysOf(animations, path);
	const target = resolveAnimationTarget({ element, path });
	const isColor = shown.type === "color";
	const kinds = isColor ? (["loop"] as const) : RULE_KINDS;
	const chosen = asked ?? (rule && isRuleKind(rule.kind) ? rule.kind : "none");
	const note = ruleNote(rule, keys, element.duration);
	const curve = rule && !asked && shown.type === "number" ? valueCurveOf({ animations, propertyPath: path, value: Number(target?.getBaseValue() ?? 0), limits: target?.limits, duration: element.duration }) : null;

	// A movement just chosen has settings the panel did not have: they come into view with it.
	const grownFor = useRef(chosen);
	useEffect(() => {
		if (grownFor.current === chosen) return;
		grownFor.current = chosen;
		panel.current?.scrollIntoView?.({ block: "nearest" });
	}, [chosen]);

	const partner = paths.length === 1 && !isColor ? partnerOf(element, path) : undefined;
	const partnerRule = partner && getRule({ animations, propertyPath: partner.path });
	const together = partner !== undefined && rule !== undefined && sameRule(rule, partnerRule);
	const along = (next: PropertyRule) => (partner && !refusalOf(element, partner.path, next) ? partner.path : undefined);

	const save = (next: ElementAnimations | undefined) => editor.timeline.updateElements({ updates: [{ trackId, elementId: element.id, patch: { animations: next } }] });
	const start = target?.param.type === "number" ? startAmount({ path, param: target.param, value: keys[0]?.value ?? Number(target.getBaseValue()), frameHeight }) : 0;

	const choose = (kind: RuleKind | "none") => {
		setAsked(null);
		if (kind === "none") {
			if (!rule) return;
			save(withRule({ animations, paths, along: together ? partner?.path : undefined, rule: undefined }));
			setSaid(t("rules.nowOff", { property: name }));
			return;
		}
		if (kind === rule?.kind) return;
		const next = firstRule(kind, { amount: start, elsewhere: endsElsewhere(animations, path), before: rule });
		if (refusalOf(element, path, next) === "keys" && keys.length === 0) {
			setAsked(kind);
			return;
		}
		// Two directions that wiggle look alive, and one alone like a fault: the other goes along, unless it does something already.
		const other = along(next);
		save(withRule({ animations, paths, along: other && (together || (kind === "wiggle" && !partnerRule)) ? other : undefined, rule: next }));
		setSaid(t("rules.nowOn", { property: name, rule: t(`rules.${kind}`) }));
	};
	/** A setting of the rule, as it is dragged or typed; committed as one Undo step. */
	const change = (fields: Partial<PropertyRule>) => {
		if (!rule) return;
		const next = withRule({ animations, paths, along: together ? partner?.path : undefined, rule: { ...rule, ...fields } as PropertyRule });
		editor.timeline.previewElements({ updates: [{ trackId, elementId: element.id, updates: { animations: next } }] });
	};
	const commit = () => editor.timeline.commitPreview();
	const changeNow = (fields: Partial<PropertyRule>) => {
		change(fields);
		commit();
	};

	/** The first keyframe, with the movement that waits for a second one. */
	const addKeyframe = () => {
		if (!asked) return;
		const time = getLocalTime();
		const next = paths.reduce<ElementAnimations | undefined>((result, propertyPath) => {
			const of = resolveAnimationTarget({ element, path: propertyPath });
			const base = of?.getBaseValue();
			if (!of || base === null || base === undefined) return result;
			const value = resolveAnimationPathValueAtTime({ animations: atRest(animations), propertyPath, localTime: time, fallbackValue: base });
			const keyed = upsertPathKeyframe({ animations: result, propertyPath, time, value, channelLayout: of.channelLayout, coerceValue: of.coerceValue });
			return setRule({ animations: keyed, propertyPath, rule: firstRule(asked, { amount: start }) });
		}, animations);
		setAsked(null);
		save(next);
		setSaid(t("rules.waiting"));
	};
	const toKeyframes = () => {
		const next = asKeyframes(element, together && partner ? [...paths, partner.path] : paths);
		save(next);
		setSaid(t("rules.nowKeyframes", { property: name, count: keysOf(next, path).length }));
	};
	const close = () => {
		toggle(key);
		document.querySelector<HTMLElement>(`[aria-controls="${CSS.escape(panelId(key))}"]`)?.focus();
	};

	const title = t("rules.button", { property: name });
	const field = (param: NumberParamDefinition, value: number, unit: string | undefined, setting: string) => (
		<PropertyParamField key={param.key} param={param} value={value} suffix={unit} onPreview={(next) => change({ [setting]: Number(next) })} onCommit={commit} />
	);
	const seconds = t("rules.secondsUnit");
	return (
		<div
			ref={panel}
			id={panelId(key)}
			role="region"
			aria-label={title}
			data-rules-panel
			data-control-keys="escape"
			className="bg-accent/40 flex flex-col gap-3 rounded-md border p-3"
			onKeyDown={(event) => {
				// In a field, the first Escape leaves the field.
				if (event.key !== "Escape" || event.target instanceof HTMLInputElement) return;
				event.stopPropagation();
				close();
			}}
		>
			<div className="flex items-start justify-between gap-2">
				<p className="text-sm font-medium text-balance">{title}</p>
				<Button variant="text" aria-label={t("common.close")} title={t("common.close")} onClick={close} className="[&>svg]:size-3.5">
					<HugeiconsIcon icon={Cancel01Icon} />
				</Button>
			</div>
			<ToggleGroup
				type="single"
				value={chosen}
				// Pressing the one that is on again keeps it.
				onValueChange={(value) => { if (value) choose(value as RuleKind | "none"); }}
				aria-label={title}
				className="grid grid-cols-3 gap-1.5"
			>
				{(["none", ...kinds] as const).map((kind) => (
					<ToggleGroupItem
						key={kind}
						value={kind}
						className="data-[state=on]:border-primary data-[state=on]:text-foreground text-muted-foreground flex h-14 min-w-0 flex-col gap-1 border px-1 text-xs [&_svg]:size-5"
					>
						<RuleSign kind={kind} />
						<span className="max-w-full truncate">{t(`rules.${kind}`)}</span>
					</ToggleGroupItem>
				))}
			</ToggleGroup>
			{isColor && <p className="text-muted-foreground text-xs">{t("rules.colorOnlyLoops")}</p>}
			{chosen !== "none" && <p className="text-muted-foreground text-xs text-pretty">{t(`rules.${chosen}Hint`)}</p>}
			{asked && (
				<>
					<p className="text-xs text-pretty">{t("rules.noMovement", { rule: t(`rules.${asked}`), property: name })}</p>
					<div className="flex flex-wrap gap-1.5">
						{!isColor && <Button variant="outline" size="sm" className="text-xs" onClick={() => choose("sway")}>{t("rules.useSway")}</Button>}
						<Button variant="outline" size="sm" className="text-xs" disabled={!isPlayheadWithinElementRange} onClick={addKeyframe}>{t("rules.addKeyframe")}</Button>
					</div>
				</>
			)}
			{curve && shown.type === "number" && <MovementView curve={curve} element={element} path={path} shown={shownNumberParam(shown)} suffix={suffix ?? (shown.unit === "percent" ? "%" : undefined)} />}
			{rule && !asked && (
				<>
					{shown.type === "number" && standsAlone(rule) && field(amountParam({ shown: shownNumberParam(shown), start }), rule.amount, amountSuffix(path, suffix ?? (shown.unit === "percent" ? "%" : undefined)), "amount")}
					{rule.kind === "sway" && field(SECONDS, rule.seconds, seconds, "seconds")}
					{rule.kind === "wiggle" && field(PER_SECOND, rule.perSecond, undefined, "perSecond")}
					{rule.kind === "wiggle" && <Button variant="outline" size="sm" className="self-start text-xs" onClick={() => changeNow({ seed: anySeed() })}>{t("rules.again")}</Button>}
					{rule.kind === "spring" && field(PAST, rule.past, "%", "past")}
					{rule.kind === "spring" && field(SETTLE, rule.settle, seconds, "settle")}
					{rule.kind === "loop" && (
						<ToggleGroup type="single" size="sm" value={rule.mode} aria-label={t("rules.loop")} onValueChange={(mode) => { if (mode) changeNow({ mode: mode as "repeat" | "mirror" }); }} className="flex-wrap justify-start">
							<ToggleGroupItem value="repeat" className="border px-2 text-xs">{t("rules.startOver")}</ToggleGroupItem>
							<ToggleGroupItem value="mirror" className="border px-2 text-xs">{t("rules.backAndForth")}</ToggleGroupItem>
						</ToggleGroup>
					)}
					{note && <p className="text-caution text-xs text-pretty">{t(note)}</p>}
					{partner && (together || along(rule)) && (
						<div className="flex items-center justify-between gap-2 text-xs">
							<span aria-hidden="true">{t("rules.sameFor", { property: t(partner.target.param.labelKey) })}</span>
							<Switch
								aria-label={t("rules.sameFor", { property: t(partner.target.param.labelKey) })}
								checked={together}
								onCheckedChange={(on) => save(on
									? withRule({ animations, paths: [], along: partner.path, rule })
									: withRule({ animations, paths: [partner.path], rule: undefined }))}
							/>
						</div>
					)}
					{note !== "rules.waiting" && (
						<div className="flex flex-col gap-1">
							<Button variant="outline" size="sm" className="self-start text-xs" onClick={toKeyframes}>{t("rules.toKeyframes")}</Button>
							<p className="text-muted-foreground text-xs text-pretty">{t("rules.toKeyframesHint")}</p>
						</div>
					)}
				</>
			)}
			<span role="status" className="sr-only">{said}</span>
		</div>
	);
}
