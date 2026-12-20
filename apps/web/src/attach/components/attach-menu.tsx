"use client";

// "Attach to…" in the clip's menu, the preview's and Properties: the same choices, in each one's kind of menu.
import { type MouseEvent as ReactMouseEvent, useEffect } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { AnchorPointIcon, Link04Icon, Unlink04Icon } from "@hugeicons/core-free-icons";
import {
	ContextMenuItem, ContextMenuLabel, ContextMenuRadioGroup, ContextMenuRadioItem, ContextMenuSeparator, ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger,
} from "@/components/ui/context-menu";
import {
	DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { formatTime } from "@/retrieval/time";
import type { ElementRef } from "@/timeline";
import { lockedRefs } from "@/timeline/lock";
import { TICKS_PER_SECOND } from "@/wasm";
import { attachClips, attachToNewController, detachClips } from "../actions";
import { isController } from "../controller";
import { elementsById } from "../follow";
import { attachMoment } from "../links";
import { pointAt, startAttachPick } from "../pick";
import { startPointPick } from "../point-pick";
import { attachTargets, clipLabel, withoutUnattachable } from "../targets";

export const CONTEXT_KIT = { Item: ContextMenuItem, Label: ContextMenuLabel, RadioGroup: ContextMenuRadioGroup, RadioItem: ContextMenuRadioItem, Separator: ContextMenuSeparator };
export const DROPDOWN_KIT = { Item: DropdownMenuItem, Label: DropdownMenuLabel, RadioGroup: DropdownMenuRadioGroup, RadioItem: DropdownMenuRadioItem, Separator: DropdownMenuSeparator };

/** What these clips can be attached to: a new controller, a clip shown now, or one picked by a click. */
export function AttachChoices({ clips, kit }: { clips: readonly ElementRef[]; kit: typeof CONTEXT_KIT | typeof DROPDOWN_KIT }) {
	const { t } = useI18n();
	const editor = useEditor();
	// Both kinds of menu take the same props here.
	const { Item, Label, RadioGroup, RadioItem, Separator } = kit as typeof CONTEXT_KIT;
	const { tracks, space } = editor.scenes.getActiveScene();
	const ids = clips.map(({ elementId }) => elementId);
	const { targets, current } = attachTargets({ tracks, ids, time: attachMoment({ tracks, ids, playhead: editor.playback.getCurrentTime() }) });
	useEffect(() => () => pointAt(null), []);
	return (
		<>
			<Item icon={<HugeiconsIcon icon={AnchorPointIcon} />} data-attach-new onSelect={() => attachToNewController(editor, clips)}>
				{t("attach.newController")}
			</Item>
			<Separator />
			{targets.length === 0 && <Label className="text-muted-foreground text-xs font-normal normal-case tracking-normal">{t("attach.none")}</Label>}
			<RadioGroup value={current ?? ""} onValueChange={(to) => { if (to !== current) attachClips(editor, { elements: clips, to }); }}>
				{targets.map((element) => (
					<RadioItem key={element.id} value={element.id} data-attach-to={element.id} onFocus={() => pointAt(element.id)} onBlur={() => pointAt(null)}>
						{isController(element) && <HugeiconsIcon icon={AnchorPointIcon} className="text-muted-foreground size-3.5 shrink-0" />}
						<span className="min-w-0 truncate">{clipLabel(element)}</span>
						<span className="text-muted-foreground ml-auto pl-3 text-xs tabular-nums">{formatTime(element.startTime / TICKS_PER_SECOND)}</span>
					</RadioItem>
				))}
			</RadioGroup>
			<Separator />
			{/* A dropdown keeps the icon's place by itself. */}
			<Item inset={kit === CONTEXT_KIT} data-attach-pick-item onSelect={() => startAttachPick(editor, clips)}>{t("attach.pick")}</Item>
			{clips.length === 1 && space !== "3d" && (
				<Item inset={kit === CONTEXT_KIT} data-attach-point-item onSelect={() => startPointPick(editor, clips[0])}>{t("attach.point.menu")}</Item>
			)}
		</>
	);
}

const stop = (event: ReactMouseEvent) => event.stopPropagation();

/** "Attach to…" and "Detach" for these clips, as items of a right-click menu. Nothing for clips without a place in the picture. */
export function attachMenuItems({ clips, tracks, inset }: { clips: readonly ElementRef[]; tracks: Parameters<typeof withoutUnattachable>[1]; inset?: boolean }) {
	const able = withoutUnattachable(clips, tracks);
	const byId = elementsById(tracks);
	const isAttached = able.some(({ elementId }) => byId.get(elementId)?.attachedTo);
	const locked = lockedRefs(tracks, able).length === able.length;
	return [
		able.length > 0 && <AttachMenu key="attach" clips={able} disabled={locked} inset={inset} />,
		isAttached && <DetachItem key="detach" clips={able} disabled={locked} inset={inset} />,
	];
}

type ItemProps = { clips: readonly ElementRef[]; disabled: boolean; inset?: boolean };

function AttachMenu({ clips, disabled, inset }: ItemProps) {
	const { t } = useI18n();
	return (
		<ContextMenuSub>
			<ContextMenuSubTrigger disabled={disabled} inset={inset} icon={inset ? undefined : <HugeiconsIcon icon={Link04Icon} />} data-attach-menu>
				{t("attach.menu")}
			</ContextMenuSubTrigger>
			<ContextMenuSubContent className="max-h-(--radix-context-menu-content-available-height) max-w-72 overflow-y-auto" collisionPadding={8} onClick={stop}>
				<AttachChoices clips={clips} kit={CONTEXT_KIT} />
			</ContextMenuSubContent>
		</ContextMenuSub>
	);
}

function DetachItem({ clips, disabled, inset }: ItemProps) {
	const { t } = useI18n();
	const editor = useEditor();
	return (
		<ContextMenuItem
			disabled={disabled}
			inset={inset}
			icon={inset ? undefined : <HugeiconsIcon icon={Unlink04Icon} />}
			data-detach
			onClick={(event: ReactMouseEvent) => {
				stop(event);
				detachClips(editor, clips);
			}}
		>
			{t("attach.detach")}
		</ContextMenuItem>
	);
}
