"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { ElementRef } from "@/timeline/types";
import { askedRecordings, fillUpdates, landscapeOffer, offerStands, timelineMemory } from "../landscape-offer";
import { useSplitLayoutRequest } from "./split-layout-dialog";

type Offer = { timeline: string; clip: ElementRef; mediaId: string };

/**
 * A quiet bar below the preview when a landscape clip lands in a vertical frame, or the frame turns
 * vertical under one (#1727): Fill the frame, Game + facecam (the split-layout dialog) or Keep bars.
 * Once per recording in each project, kept in this browser; it goes when the clip is moved, sized,
 * masked, locked or deleted. Recordings already on a timeline when it is first opened are not new.
 */
export function LandscapeClipBar({ hidden = false }: { hidden?: boolean }) {
	const { t } = useI18n();
	const editor = useEditor();
	const projectId = useEditor((e) => e.project.getActiveOrNull()?.metadata.id ?? null);
	const scene = useEditor((e) => e.scenes.getActiveSceneOrNull());
	const assets = useEditor((e) => e.media.getAssets());
	const size = useEditor((e) => {
		const canvas = e.project.getCanvasSizeOrNull();
		return canvas ? [canvas.width, canvas.height] : null;
	});
	const canvas = useMemo(() => (size ? { width: size[0], height: size[1] } : null), [size]);
	const [offer, setOffer] = useState<Offer | null>(null);
	// Where focus goes from a button of the bar as the bar goes: it stays here, by the preview.
	const home = useRef<HTMLDivElement>(null);
	const timeline = projectId && scene ? `${projectId}/${scene.id}` : null;

	useEffect(() => {
		if (!projectId || !scene || !timeline) return;
		const looked = timelineMemory.look(timeline, scene.tracks, canvas);
		if (!looked) return;
		const found = landscapeOffer({ known: looked.known, tracks: scene.tracks, assets, canvas, asked: (mediaId) => askedRecordings.has(projectId, mediaId) });
		if (!found) return;
		askedRecordings.add(projectId, found.mediaId);
		setOffer({ timeline, ...found });
	}, [projectId, scene, timeline, assets, canvas]);

	const stands = !!offer && !!scene && offer.timeline === timeline && offerStands({ tracks: scene.tracks, clip: offer.clip, canvas });
	useEffect(() => {
		if (offer && !stands) setOffer(null);
	}, [offer, stands]);

	const settle = () => {
		if (home.current?.contains(document.activeElement)) home.current.focus({ preventScroll: true });
		setOffer(null);
	};
	const fill = () => {
		// The timeline as it is now, not as this bar last drew it.
		const now = editor.scenes.getActiveSceneOrNull();
		if (offer && now) {
			const updates = fillUpdates({
				tracks: now.tracks,
				mediaId: offer.mediaId,
				asset: editor.media.getAssets().find(({ id }) => id === offer.mediaId) ?? null,
				canvas: editor.project.getCanvasSizeOrNull(),
			});
			if (updates.length) editor.timeline.updateElements({ updates });
		}
		settle();
	};
	const split = () => {
		if (offer) useSplitLayoutRequest.setState({ clip: offer.clip });
		settle();
	};
	const shown = stands && !hidden;

	return (
		<div ref={home} tabIndex={-1} className="outline-none">
			{/* Always mounted: a live region that comes with its text is often not read out. */}
			<span role="status" aria-live="polite" className="sr-only" data-landscape-status="">
				{shown ? t("landscapeBar.wider") : ""}
			</span>
			{shown && (
				<div
					role="group"
					aria-label={t("landscapeBar.wider")}
					// On a phone, one row of buttons: two rows left the preview a thumbnail. The sentence is the
					// group's label there, read out by the status above.
					className="flex flex-wrap items-center gap-2 border-t px-3 py-2 text-sm max-sm:flex-nowrap max-sm:overflow-x-auto"
					data-landscape-bar=""
				>
					<span className="text-muted-foreground mr-auto max-sm:sr-only">{t("landscapeBar.wider")}</span>
					<Button type="button" variant="outline" size="sm" className="shrink-0" onClick={fill} data-landscape-action="fill">
						{t("landscapeBar.fill")}
					</Button>
					<Button type="button" variant="outline" size="sm" className="shrink-0" onClick={split} data-landscape-action="split">
						{t("landscapeBar.split")}
					</Button>
					<Button type="button" variant="ghost" size="sm" className="shrink-0" onClick={settle} data-landscape-action="keep">
						{t("landscapeBar.keep")}
					</Button>
				</div>
			)}
		</div>
	);
}
