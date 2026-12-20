"use client";

import { useCallback, useContext, useEffect, useMemo, useState, type DragEvent, type ReactNode } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { toast } from "sonner";
import { DragDropVerticalIcon, MoreHorizontalIcon, PlusSignIcon, SlidersVerticalIcon } from "@hugeicons/core-free-icons";
import { Section, SectionContent, SectionFields, SectionHeader, SectionTitle } from "@/components/section";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { StaticMessageKey } from "@/i18n/translate";
import {
	CHARACTER_EFFECTS,
	characterOf,
	addAudioFx,
	audioFxOn,
	audioFxOnPatch,
	audioFxResetPatch,
	moveInChain,
	readAudioChain,
	recommendedChain,
	removeAudioFx,
	unusualOrder,
	writeAudioChain,
	type AudioFx,
	type CharacterEffect,
} from "@/media/audio-chain";
import { isDynamicsFx } from "@/media/audio-dynamics";
import type { ParamValue } from "@/params";
import { getElementParam } from "@/params/registry";
import { usePropertiesStore } from "@/components/editor/panels/properties/stores/properties-store";
import { InPropertiesList } from "@/components/editor/panels/properties/in-list";
import { otherSoundClips, planTrackAudioEffects } from "@/editing/track-audio-effects";
import type { SceneTracks, TimelineElement } from "@/timeline";
import { toastLockedClips } from "@/timeline/locked-toast";
import { cn } from "@/utils/ui";
import { CompressorSection } from "./compressor-section";
import { DynamicsSection, dynamicsNameKey } from "./dynamics-section";
import { EqualizerSection } from "./equalizer-section";
import { ReverbSection } from "./reverb-section";
import { SaturationSection } from "./saturation-section";
import { PropertyParamField } from "./property-param-field";

/** What a drag of an effect in the chain carries, so other drags (files, clips) pass by. */
const DRAG_TYPE = "application/x-bopcut-audio-effect";

const CHARACTER_NAMES: Record<CharacterEffect, StaticMessageKey> = {
	muffled: "params.audioEffectMuffled",
	echo: "params.audioEffectEcho",
	radio: "params.audioEffectRadio",
	robot: "params.audioEffectRobot",
};

/** The effect's name as the chain shows it: the muffled/echo/radio/robot one by the kind it is. */
export function audioFxNameKey(fx: AudioFx, params: Record<string, unknown>): StaticMessageKey {
	if (isDynamicsFx(fx)) return dynamicsNameKey(fx);
	if (fx === "eq") return "properties.equalizer";
	if (fx === "comp") return "properties.compressor";
	if (fx === "sat") return "properties.saturation";
	if (fx === "rev") return "properties.reverb";
	return CHARACTER_NAMES[characterOf(params) ?? "echo"];
}

function findElement(tracks: SceneTracks | null, id: string): TimelineElement | null {
	if (!tracks) return null;
	for (const track of [...tracks.overlay, tracks.main, ...tracks.audio]) {
		const found = track.elements.find((element) => element.id === id);
		if (found) return found;
	}
	return null;
}

/**
 * The effects on a clip's sound as a chain, the way sound apps show them: only the ones added, top to
 * bottom in the order they run, each with a switch, a fold, a grip to drag it to another place and a
 * menu. A new effect goes where it usually belongs; an order that changes the sound a lot gets a note,
 * never a block. "Hear without effects" compares in preview only.
 */
export function AudioEffectsTab({ element, trackId }: { element: TimelineElement; trackId: string }) {
	const { t } = useI18n();
	const editor = useEditor();
	// The clip as preview shows it, so a drag in a section shows here too.
	const live = useEditor(useCallback((e) => findElement(e.timeline.getPreviewTracks(), element.id) ?? element, [element]));
	const params = "params" in live ? live.params : {};
	const chain = useMemo(() => readAudioChain(params), [params]);
	const unusual = unusualOrder(chain, params);
	// The one just added opens, whatever its section remembered.
	const [added, setAdded] = useState<AudioFx | null>(null);
	const [bypassed, setBypassed] = useState(false);
	const [dragged, setDragged] = useState<AudioFx | null>(null);
	const [dropIndex, setDropIndex] = useState<number | null>(null);
	const inList = useContext(InPropertiesList);

	// The comparison is for while this tab is open: leaving it (or the clip) hears the effects again.
	useEffect(() => () => editor.audio.setClipEffectsBypassed(element.id, false), [editor, element.id]);
	// With no effect left (removed, or undone) there is nothing to compare, and its button is gone.
	useEffect(() => {
		if (chain.length > 0 || !bypassed) return;
		setBypassed(false);
		editor.audio.setClipEffectsBypassed(element.id, false);
	}, [chain.length, bypassed, editor, element.id]);

	const apply = useCallback((patch: Record<string, ParamValue>) => {
		editor.timeline.previewElements({ updates: [{ trackId, elementId: element.id, updates: { params: patch } as Partial<TimelineElement> }] });
		editor.timeline.commitPreview();
	}, [editor, trackId, element.id]);

	const move = (from: number, to: number) => apply(writeAudioChain(moveInChain(chain, from, to)));
	const add = (fx: AudioFx, character?: CharacterEffect) => {
		apply(addAudioFx(params, fx, character));
		setAdded(fx);
	};
	// How many other clips on its track can have its effects.
	const others = useEditor(useCallback((e) => {
		const scene = e.scenes.getActiveSceneOrNull();
		return scene ? otherSoundClips({ tracks: scene.tracks, source: { trackId, elementId: element.id }, mediaAssets: e.media.getAssets() }).clips.length : 0;
	}, [trackId, element.id]));
	const giveToTrack = () => {
		const { tracks } = editor.scenes.getActiveScene();
		const plan = planTrackAudioEffects({ tracks, source: { trackId, elementId: element.id }, mediaAssets: editor.media.getAssets() });
		if (plan.locked) toastLockedClips(plan.locked);
		if (!plan.updates.length) {
			toast.info(t("properties.audioEffectsToTrackSame"));
			return;
		}
		editor.command.named("history.audioEffectsToTrack", () => editor.timeline.updateElements({ updates: plan.updates }));
		toast.success(t("properties.audioEffectsToTrackDone", { count: plan.updates.length }));
	};
	const toggleBypass = () => {
		const next = !bypassed;
		setBypassed(next);
		editor.audio.setClipEffectsBypassed(element.id, next);
	};

	const endDrag = () => {
		setDragged(null);
		setDropIndex(null);
	};
	const onDragOver = (index: number) => (event: DragEvent<HTMLLIElement>) => {
		if (!dragged) return;
		event.preventDefault();
		event.dataTransfer.dropEffect = "move";
		if (index !== dropIndex) setDropIndex(index);
	};
	const onDrop = (index: number) => (event: DragEvent<HTMLLIElement>) => {
		if (!dragged) return;
		event.preventDefault();
		const from = chain.indexOf(dragged);
		if (from !== -1 && from !== index) move(from, index);
		endDrag();
	};

	return (
		<div className="flex flex-col" data-audio-effects="">
			<div className="flex h-11 shrink-0 items-center gap-2 border-b px-3.5">
				<SectionTitle className="text-foreground">{t("properties.audioEffects")}</SectionTitle>
				{chain.length > 0 && (
					<Button
						variant={bypassed ? "secondary" : "ghost"}
						size="sm"
						className="ml-auto h-7"
						aria-pressed={bypassed}
						title={t("properties.compareWithoutHint")}
						onClick={toggleBypass}
						data-audio-effects-bypass=""
					>
						{t("properties.compareWithout")}
					</Button>
				)}
			</div>
			{chain.length === 0 && inList ? (
				// In the one list, an empty chain is one row, as the clip's other empty parts are.
				<div className="flex items-center justify-between gap-2 px-3.5 py-3 text-sm" data-empty-part="" data-audio-effects-empty="">
					<span className="text-muted-foreground">{t("properties.noEffects")}</span>
					<AddEffectMenu chain={chain} onAdd={add} compact />
				</div>
			) : chain.length === 0 ? (
				<div className="flex flex-col items-center gap-3 px-6 py-8 text-center" data-audio-effects-empty="">
					<HugeiconsIcon icon={SlidersVerticalIcon} className="text-muted-foreground size-9" strokeWidth={1} />
					<div className="flex flex-col gap-1.5">
						<h3 className="text-foreground text-sm font-medium">{t("properties.noEffects")}</h3>
						<p className="text-muted-foreground max-w-56 text-xs text-balance">{t("properties.audioEffectsHint")}</p>
					</div>
					<AddEffectMenu chain={chain} onAdd={add} primary />
				</div>
			) : (
				<>
					{chain.length > 1 && (
						<p className="text-muted-foreground px-3.5 pt-2 text-xs">{t("properties.audioEffectsOrderHint")}</p>
					)}
					<ul className={cn("flex flex-col", bypassed && "opacity-60")} aria-label={t("properties.audioEffects")}>
						{chain.map((fx, index) => {
							const from = dragged === null ? -1 : chain.indexOf(dragged);
							const target = dropIndex === index && from !== -1 && from !== index;
							const name = t(audioFxNameKey(fx, params));
							const controls = (
								<ChainControls
									name={name}
									onDragStart={(event) => {
										setDragged(fx);
										event.dataTransfer.effectAllowed = "move";
										event.dataTransfer.setData(DRAG_TYPE, fx);
										// The whole card follows the pointer, not just the grip.
										const card = event.currentTarget.closest("li");
										if (card) event.dataTransfer.setDragImage(card, 24, 22);
									}}
									onDragEnd={endDrag}
									onMoveUp={index > 0 ? () => move(index, index - 1) : undefined}
									onMoveDown={index < chain.length - 1 ? () => move(index, index + 1) : undefined}
									onReset={() => apply(audioFxResetPatch(fx, params))}
									onRemove={() => apply(removeAudioFx(params, fx))}
								/>
							);
							return (
								<li
									key={fx}
									className={cn(
										"list-none",
										dragged === fx && "opacity-40",
										target && index < from && "border-primary border-t-2",
										target && index > from && "border-primary border-b-2",
									)}
									data-audio-effect={fx}
									onDragOver={onDragOver(index)}
									onDrop={onDrop(index)}
								>
									{fx === "eq" && <EqualizerSection element={element} trackId={trackId} controls={controls} open={added === "eq" || undefined} />}
									{fx === "comp" && <CompressorSection element={element} trackId={trackId} controls={controls} open={added === "comp" || undefined} />}
									{fx === "sat" && <SaturationSection element={element} trackId={trackId} controls={controls} open={added === "sat" || undefined} />}
									{fx === "rev" && <ReverbSection element={element} trackId={trackId} controls={controls} open={added === "rev" || undefined} />}
									{isDynamicsFx(fx) && <DynamicsSection fx={fx} element={element} trackId={trackId} controls={controls} open={added === fx || undefined} />}
									{fx === "fx" && (
										<CharacterEffectSection element={element} params={params} name={name} controls={controls} open={added === "fx" || undefined} apply={apply} trackId={trackId} />
									)}
								</li>
							);
						})}
					</ul>
					{unusual && (
						<div role="note" className="bg-muted/50 mx-3.5 mt-3 flex items-center gap-2 rounded-md px-3 py-2 text-xs" data-audio-effects-unusual="">
							<span className="flex-1">
								{t("properties.audioEffectsUnusual", { first: t(audioFxNameKey(unusual.first, params)), then: t(audioFxNameKey(unusual.then, params)) })}
							</span>
							<Button variant="outline" size="sm" className="h-7 shrink-0" onClick={() => apply(writeAudioChain(recommendedChain(chain)))}>
								{t("properties.audioEffectsUsualOrder")}
							</Button>
						</div>
					)}
					<div className="flex flex-col gap-2 p-3.5">
						<AddEffectMenu chain={chain} onAdd={add} />
						{others > 0 && (
							<Button variant="ghost" size="sm" className="w-full" title={t("properties.audioEffectsToTrackHint")} onClick={giveToTrack} data-audio-effects-to-track="">
								{t("properties.audioEffectsToTrack", { count: others })}
							</Button>
						)}
					</div>
				</>
			)}
		</div>
	);
}

/** The grip and the menu of an effect in the chain; its switch and fold are its section's own. */
function ChainControls({ name, onDragStart, onDragEnd, onMoveUp, onMoveDown, onReset, onRemove }: {
	name: string;
	onDragStart: (event: DragEvent<HTMLSpanElement>) => void;
	onDragEnd: () => void;
	onMoveUp?: () => void;
	onMoveDown?: () => void;
	onReset: () => void;
	onRemove: () => void;
}) {
	const { t } = useI18n();
	return (
		<>
			{/* For the pointer; the menu moves it with a keyboard or a touch screen. */}
			<span
				draggable
				aria-hidden
				title={t("properties.audioEffectDrag", { name })}
				className="text-muted-foreground hover:text-foreground flex h-8 w-6 cursor-grab items-center justify-center active:cursor-grabbing"
				onDragStart={onDragStart}
				onDragEnd={onDragEnd}
				data-audio-effect-grip=""
			>
				<HugeiconsIcon icon={DragDropVerticalIcon} className="size-4" />
			</span>
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<Button variant="ghost" size="icon" aria-label={t("properties.audioEffectMenu", { name })}>
						<HugeiconsIcon icon={MoreHorizontalIcon} />
					</Button>
				</DropdownMenuTrigger>
				<DropdownMenuContent align="end">
					<DropdownMenuItem disabled={!onMoveUp} onSelect={onMoveUp}>{t("properties.audioEffectMoveUp")}</DropdownMenuItem>
					<DropdownMenuItem disabled={!onMoveDown} onSelect={onMoveDown}>{t("properties.audioEffectMoveDown")}</DropdownMenuItem>
					<DropdownMenuSeparator />
					<DropdownMenuItem onSelect={onReset}>{t("properties.audioEffectReset")}</DropdownMenuItem>
					<DropdownMenuItem variant="destructive" onSelect={onRemove}>{t("properties.audioEffectRemove")}</DropdownMenuItem>
				</DropdownMenuContent>
			</DropdownMenu>
		</>
	);
}

/** The effects to add, grouped by what they do; one already in the chain is greyed. */
export const ADD_EFFECT_GROUPS: readonly { labelKey: StaticMessageKey; items: readonly { fx: AudioFx; character?: CharacterEffect; nameKey: StaticMessageKey }[] }[] = [
	{
		labelKey: "properties.audioEffectsCleanup",
		items: [{ fx: "gate", nameKey: "properties.noiseGate" }, { fx: "deess", nameKey: "properties.deEsser" }],
	},
	{ labelKey: "properties.audioEffectsTone", items: [{ fx: "eq", nameKey: "properties.equalizer" }, { fx: "sat", nameKey: "properties.saturation" }] },
	{
		labelKey: "properties.audioEffectsDynamics",
		items: [{ fx: "comp", nameKey: "properties.compressor" }, { fx: "limit", nameKey: "properties.limiter" }],
	},
	{
		labelKey: "properties.audioEffectsSpace",
		items: [{ fx: "rev", nameKey: "properties.reverb" }],
	},
	{
		labelKey: "properties.audioEffectsCharacter",
		items: CHARACTER_EFFECTS.map((character) => ({ fx: "fx" as const, character, nameKey: CHARACTER_NAMES[character] })),
	},
];

function AddEffectMenu({ chain, onAdd, primary, compact }: {
	chain: readonly AudioFx[];
	onAdd: (fx: AudioFx, character?: CharacterEffect) => void;
	/** The empty tab's one action. */
	primary?: boolean;
	/** Beside a line of text, not a row of its own. */
	compact?: boolean;
}) {
	const { t } = useI18n();
	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<Button variant={primary ? "default" : "outline"} size="sm" className={cn(!primary && !compact && "w-full")} data-audio-effects-add="">
					<HugeiconsIcon icon={PlusSignIcon} />
					{t("properties.addAudioEffect")}
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align={primary ? "center" : compact ? "end" : "start"} className="min-w-48">
				{ADD_EFFECT_GROUPS.map((group, index) => (
					<div key={group.labelKey}>
						{index > 0 && <DropdownMenuSeparator />}
						<DropdownMenuLabel className="text-muted-foreground text-xs font-normal">{t(group.labelKey)}</DropdownMenuLabel>
						{group.items.map((item) => (
							<DropdownMenuItem
								key={`${item.fx}:${item.character ?? ""}`}
								disabled={chain.includes(item.fx)}
								onSelect={() => onAdd(item.fx, item.character)}
							>
								{t(item.nameKey)}
							</DropdownMenuItem>
						))}
					</div>
				))}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

/** Muffled, echo, radio or robot: which one and how much, with a switch to hear the clip without it. */
function CharacterEffectSection({ element, trackId, params, name, controls, open, apply }: {
	element: TimelineElement;
	trackId: string;
	params: Record<string, unknown>;
	name: string;
	controls: ReactNode;
	open?: boolean;
	apply: (patch: Record<string, ParamValue>) => void;
}) {
	const { t } = useI18n();
	const editor = useEditor();
	const on = audioFxOn("fx", params);
	const kind = getElementParam({ element, key: "audioEffect" });
	const amount = getElementParam({ element, key: "audioEffectAmount" });
	// Taking it off is the menu's Remove: the list offers only the kinds.
	const kinds = useMemo(() => (kind?.type === "select" ? { ...kind, options: kind.options.filter((option) => option.value !== "none") } : null), [kind]);
	const preview = (patch: Record<string, ParamValue>) =>
		editor.timeline.previewElements({ updates: [{ trackId, elementId: element.id, updates: { params: patch } as Partial<TimelineElement> }] });
	const commit = () => editor.timeline.commitPreview();
	return (
		<Section sectionKey={`${element.id}:audio:character`} collapsible forceOpen={open} className="border-t">
			<SectionHeader
				trailing={
					<>
						{controls}
						<Switch
							checked={on}
							aria-label={t("properties.audioEffectOn", { name })}
							onCheckedChange={(checked) => apply(audioFxOnPatch("fx", checked))}
						/>
					</>
				}
			>
				<SectionTitle>{name}</SectionTitle>
			</SectionHeader>
			<SectionContent>
				<SectionFields className={cn(!on && "opacity-60")}>
					{kinds && (
						<PropertyParamField param={kinds} value={characterOf(params) ?? "echo"} onPreview={(value) => preview({ audioEffect: value })} onCommit={commit} />
					)}
					{amount && (
						<PropertyParamField
							param={amount}
							value={Number(params.audioEffectAmount ?? (amount.type === "number" ? amount.default : 50))}
							suffix="%"
							onPreview={(value) => preview({ audioEffectAmount: value })}
							onCommit={commit}
						/>
					)}
				</SectionFields>
			</SectionContent>
		</Section>
	);
}

/** One line in a clip's Audio tab: the effects it has, and the way to them. */
export function AudioEffectsSummary({ element }: { element: TimelineElement }) {
	const { t } = useI18n();
	const openTab = usePropertiesStore((state) => state.openTab);
	const params = "params" in element ? element.params : {};
	const chain = readAudioChain(params);
	return (
		<div className="flex items-center gap-2 border-t px-3.5 py-2.5 text-sm" data-audio-effects-summary="">
			<span className="text-muted-foreground shrink-0">{t("properties.audioEffects")}</span>
			<span className="min-w-0 flex-1 truncate text-right text-xs">
				{chain.length === 0 ? t("properties.noEffects") : chain.map((fx) => t(audioFxNameKey(fx, params))).join(" → ")}
			</span>
			<Button variant="outline" size="sm" className="h-7 shrink-0" onClick={() => openTab({ elementType: element.type, tabId: "audioEffects" })}>
				{t("properties.audioEffectsOpen")}
			</Button>
		</div>
	);
}
