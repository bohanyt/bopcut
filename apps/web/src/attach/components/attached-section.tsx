"use client";

import { HugeiconsIcon } from "@hugeicons/react";
import { AnchorPointIcon, ArrowDown01Icon, Target02Icon, Unlink04Icon } from "@hugeicons/core-free-icons";
import { Section, SectionContent, SectionField, SectionFields } from "@/components/section";
import { FollowersLine } from "@/components/editor/panels/properties/rules/follow-controls";
import { Button, TOUCH_HIT_AREA } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { formatTime } from "@/retrieval/time";
import type { TimelineElement } from "@/timeline";
import { isLockedElement } from "@/timeline/lock";
import { TICKS_PER_SECOND } from "@/wasm";
import { cn } from "@/utils/ui";
import { detachClips } from "../actions";
import { isController } from "../controller";
import { showMoment, stopFollowing } from "../follow-point";
import { lostStretches } from "../point-path";
import { startPointPick } from "../point-pick";
import { canAttach, clipLabel, followedClip, followersOf } from "../targets";
import { AttachChoices, DROPDOWN_KIT } from "./attach-menu";

/** The clip this one goes with now: its id, its name and whether it is a controller; null when it is not attached. */
function useFollowed(element: TimelineElement): readonly [string, string, boolean] | null {
	return useEditor((e) => {
		const scene = e.scenes.getActiveSceneOrNull();
		const clip = element.attachedTo && scene && followedClip(element, scene.tracks, e.playback.getCurrentTime());
		return clip ? ([clip.id, clipLabel(clip), isController(clip)] as const) : null;
	});
}

/** Over the numbers of an attached clip: what they leave out. */
export function AttachedNote({ element }: { element: TimelineElement }) {
	const { t } = useI18n();
	const followed = useFollowed(element);
	if (!followed) return null;
	return <p role="note" data-attached-note className="text-muted-foreground px-4 pt-4 text-xs">{t("attach.ownNumbers", { name: followed[1] })}</p>;
}

/** Under a clip's Transform: what it is attached to, and what is attached to it. */
export function AttachedSection({ element, trackId }: { element: TimelineElement; trackId: string }) {
	const { t } = useI18n();
	const editor = useEditor();
	const followed = useFollowed(element);
	const followers = useEditor((e) => followersOf(element.id, e.scenes.getActiveScene().tracks).flatMap((ref) => [ref.trackId, ref.elementId]));
	if (!canAttach(element)) return null;
	const clips = [{ trackId, elementId: element.id }];
	const count = followers.length / 2;
	const select = (ids: readonly string[]) => {
		const { overlay, main } = editor.scenes.getActiveScene().tracks;
		const elements = [...overlay, main].flatMap((track) => track.elements.filter(({ id }) => ids.includes(id)).map(({ id }) => ({ trackId: track.id, elementId: id })));
		if (elements.length > 0) editor.selection.setSelectedElements({ elements });
	};
	return (
		<Section sectionKey={`${element.id}:attached`}>
			<SectionContent className="pt-4">
				<SectionFields>
					<SectionField label={t("attach.to")}>
						<div className="flex items-center gap-2">
							<DropdownMenu>
								<DropdownMenuTrigger asChild>
									<Button variant="outline" size="sm" className="min-w-0 flex-1 justify-between gap-2 font-normal" aria-label={`${t("attach.to")}: ${followed?.[1] ?? t("attach.nothing")}`} data-attached-to={followed?.[0] ?? ""}>
										<span className={cn("flex min-w-0 items-center gap-1.5", !followed && "text-muted-foreground")}>
											{followed?.[2] && <HugeiconsIcon icon={AnchorPointIcon} className="size-3.5 shrink-0" />}
											<span className="truncate">{followed?.[1] ?? t("attach.nothing")}</span>
										</span>
										<HugeiconsIcon icon={ArrowDown01Icon} className="size-3.5 shrink-0" />
									</Button>
								</DropdownMenuTrigger>
								{/* The focus goes back to the button, as this menu's does not by itself. */}
								<DropdownMenuContent align="start" collisionPadding={8} className="max-h-(--radix-dropdown-menu-content-available-height) w-64 max-w-[calc(100vw-1rem)] overflow-y-auto" onCloseAutoFocus={() => undefined}>
									<AttachChoices clips={clips} kit={DROPDOWN_KIT} />
									{followed && (
										<>
											<DropdownMenuSeparator />
											<DropdownMenuItem icon={<HugeiconsIcon icon={Unlink04Icon} />} data-detach onSelect={() => detachClips(editor, clips)}>{t("attach.detach")}</DropdownMenuItem>
										</>
									)}
								</DropdownMenuContent>
							</DropdownMenu>
							{followed && (
								<Button variant="outline" size="icon" className={cn("size-8 shrink-0", TOUCH_HIT_AREA)} aria-label={t("attach.select", { name: followed[1] })} title={t("attach.select", { name: followed[1] })} data-select-followed onClick={() => select([followed[0]])}>
									<HugeiconsIcon icon={Target02Icon} className="size-4" />
								</Button>
							)}
						</div>
					</SectionField>
					{followed && element.attachedTo?.offset && <PointLines element={element} trackId={trackId} name={followed[1]} />}
					{count > 0 && (
						<SectionField label={t("attach.followers")}>
							<Button variant="outline" size="sm" className="self-start" data-select-followers onClick={() => select(followers)}>{t("attach.selectFollowers", { count })}</Button>
						</SectionField>
					)}
					{count === 0 && isController(element) && <p role="note" className="text-muted-foreground text-xs">{t("attach.controllerEmpty")}</p>}
					<FollowersLine id={element.id} />
				</SectionFields>
			</SectionContent>
		</Section>
	);
}

/** Of a clip that follows a point in a video: where the point was lost, and the ways to put it back or let it go. */
function PointLines({ element, trackId, name }: { element: TimelineElement; trackId: string; name: string }) {
	const { t } = useI18n();
	const editor = useEditor();
	const clip = { trackId, elementId: element.id };
	const disabled = useEditor((e) => { const found = e.timeline.getElementsWithTracks({ elements: [clip] })[0]; return !!found && isLockedElement(found.track, found.element); });
	const isFlat = useEditor((e) => e.scenes.getActiveSceneOrNull()?.space !== "3d");
	const time = (ticks: number) => formatTime((element.startTime + ticks) / TICKS_PER_SECOND);
	const { size, turn } = element.attachedTo!;
	const follows = size !== undefined ? (turn !== undefined ? "attach.point.followsBoth" : "attach.point.followsSize") : turn !== undefined ? "attach.point.followsTurn" : "attach.point.follows";
	return (
		<div className="flex flex-col gap-2" data-follows-point>
			<p className="text-muted-foreground text-xs">{t(follows, { name })}</p>
			<div className="flex flex-wrap gap-1.5">
				{lostStretches(element).map(({ from, to }) => (
					<Button key={from} variant="outline" size="sm" className="border-caution/60 tabular-nums" data-point-lost onClick={() => showMoment(editor, element.startTime + from)}>
						{t("attach.point.lostSpan", { from: time(from), to: time(to) })}
					</Button>
				))}
				{isFlat && <Button variant="outline" size="sm" disabled={disabled} data-point-again onClick={() => startPointPick(editor, clip, { again: true })}>{t("attach.point.again")}</Button>}
				<Button variant="outline" size="sm" disabled={disabled} data-point-stop onClick={() => stopFollowing(editor, clip)}>{t("attach.point.stop")}</Button>
			</div>
		</div>
	);
}
