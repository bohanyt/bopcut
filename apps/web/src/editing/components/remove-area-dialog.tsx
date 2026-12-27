"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { create } from "zustand";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { SourceRect } from "@/reframe/split-layout";
import type { ElementRef } from "@/timeline/types";
import { cn } from "@/utils/ui";
import { findBackground, type FoundBackground, removeAreaFromClip } from "../remove-area";
import { PictureBox, PictureCanvas, readClipPicture, useClipPicture } from "./picture-box";
import { drawWithoutArea, fitArea, REMOVE_FILLS, type RemoveArea, type RemoveFill } from "../remove-area-fill";

/** The clip something is being taken out of, or null. */
export const useRemoveAreaRequest = create<{ clip: ElementRef | null }>(() => ({ clip: null }));

const FILL_LABELS = { delogo: "removeArea.fromAround", background: "removeArea.background", blur: "removeArea.blur", pixelate: "removeArea.squares" } as const satisfies Record<RemoveFill, string>;
/** The longest side the picture is drawn at: enough for a small logo, quick to redraw while the box is drawn. */
const LONGEST = 1280;

/** How long the box stays as it is before its background is looked for. */
const SETTLED_MS = 250;

/** Asks what to take out of the clip and how to fill it, then runs it. Mounted once in the editor. */
export function RemoveAreaHost({ read = readClipPicture }: { read?: typeof readClipPicture }) {
	const clip = useRemoveAreaRequest((state) => state.clip);
	const editor = useEditor();
	const { t } = useI18n();
	const find = useCallback((area: RemoveArea, signal: AbortSignal) => findBackground({ editor, clip: clip!, area, signal }), [editor, clip]);
	const close = () => useRemoveAreaRequest.setState({ clip: null });
	const shown = useClipPicture({ editor, clip, read, failed: () => {
		close();
		toast.error(t("removeArea.noPicture"));
	} });
	if (!clip || !shown) return null;
	return (
		<RemoveAreaDialog
			key={`${clip.trackId}:${clip.elementId}`}
			picture={shown.picture}
			// A picture has no other moments.
			findBackground={editor.timeline.getElementsWithTracks({ elements: [clip] })[0]?.element.type === "video" ? find : undefined}
			onCancel={close}
			onConfirm={({ area, fill, follow }) => {
				close();
				void removeAreaFromClip({ editor, clip, area, fill, ...(follow && { follow: shown.at }) });
			}}
		/>
	);
}

/** A box is drawn by dragging over the picture, and moved by dragging inside it; the picture shows the result. */
export function RemoveAreaDialog({ picture, findBackground, onCancel, onConfirm }: {
	picture: ImageBitmap;
	/** Reads what is behind an area at other moments; without it that fill is not offered. */
	findBackground?: (area: RemoveArea, signal: AbortSignal) => Promise<FoundBackground>;
	onCancel: () => void;
	/** `follow`: the box goes along with what is in it. */
	onConfirm: (choice: { area: RemoveArea; fill: RemoveFill; follow: boolean }) => void;
}) {
	const { t } = useI18n();
	const [box, setBox] = useState<SourceRect | null>(null);
	const [fill, setFill] = useState<RemoveFill>("delogo");
	const [moves, setMoves] = useState(false);
	const [dragging, setDragging] = useState(false);
	const [found, setFound] = useState<FoundBackground | "failed" | null>(null);
	const { width, height } = picture;
	const scale = Math.min(1, LONGEST / Math.max(width, height));
	const area = useMemo(() => box && { x: box.x * width, y: box.y * height, width: box.width * width, height: box.height * height }, [box, width, height]);
	const usable = area && fitArea(area, width, height, fill) ? area : null;
	// A picture has no other moments, and the background is taken from around the whole way.
	const canFollow = !!findBackground && fill !== "background";
	const follow = canFollow && moves;
	const wanted = fill === "background" && !dragging ? usable : null;

	useEffect(() => {
		if (!wanted || !findBackground) return;
		const cancel = new AbortController();
		let opened: ImageBitmap | null = null;
		const timer = setTimeout(() => findBackground(wanted, cancel.signal).then((background) => {
			opened = background.picture;
			if (cancel.signal.aborted) opened.close();
			else setFound(background);
		}, () => { if (!cancel.signal.aborted) setFound("failed"); }), SETTLED_MS);
		return () => {
			clearTimeout(timer);
			cancel.abort();
			setFound(null);
			opened?.close();
		};
	}, [wanted, findBackground]);

	const background = found !== "failed" && wanted ? found : null;
	const draw = useCallback((canvas: HTMLCanvasElement) => {
		drawWithoutArea({ canvas, picture, size: picture, area, fill, background: background?.picture });
	}, [picture, area, fill, background]);

	return (
		<Dialog open onOpenChange={(open) => { if (!open) onCancel(); }}>
			{/* A tall picture fits the window too: it is at most half its height, and the rest scrolls. */}
			<DialogContent className="max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-3xl">
				<DialogHeader>
					<DialogTitle>{t("removeArea.title")}</DialogTitle>
					<DialogDescription>{t("removeArea.draw")}</DialogDescription>
				</DialogHeader>
				<DialogBody className="min-h-0 gap-4 overflow-y-auto">
					<PictureBox label={t("removeArea.area")} width={width} height={height} box={box} onBox={setBox} usable={!!usable} onDragging={setDragging}>
						<PictureCanvas width={Math.round(width * scale)} height={Math.round(height * scale)} draw={draw} />
					</PictureBox>
					<div role="group" aria-label={t("removeArea.fill")} className={cn("grid gap-1.5", findBackground ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-3")}>
						{REMOVE_FILLS.filter((each) => each !== "background" || findBackground).map((each) => (
							<Button key={each} type="button" variant="outline" aria-pressed={fill === each} data-remove-fill={each} onClick={() => setFill(each)}
								className={cn("h-auto min-h-9 px-2 whitespace-normal", fill === each && "border-primary bg-primary/15 hover:bg-primary/20")}>
								{t(FILL_LABELS[each])}
							</Button>
						))}
					</div>
					{canFollow && (
						<label className="flex w-fit items-center gap-2 text-sm">
							<Checkbox checked={moves} onCheckedChange={(checked) => setMoves(checked === true)} />
							{t("removeArea.follow")}
						</label>
					)}
					<p className="text-muted-foreground text-xs">{t(fill === "background" ? "removeArea.backgroundNote" : follow ? "removeArea.followNote" : "removeArea.note")}</p>
					{/* Its place is kept, so the picture does not move under a drag when the words come and go. */}
					{fill === "background" && (
						<p role="status" className={cn("min-h-8 text-xs sm:min-h-4", (found === "failed" || background?.steady === false) && "text-caution")}>
							{wanted && (!found ? t("removeArea.searching") : found === "failed" ? t("removeArea.notFound") : !found.steady && t("removeArea.moving"))}
						</p>
					)}
				</DialogBody>
				<DialogFooter>
					<Button variant="outline" onClick={onCancel}>{t("common.cancel")}</Button>
					<Button disabled={!usable} onClick={() => usable && onConfirm({ area: usable, fill, follow })}>{t("removeArea.apply")}</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
