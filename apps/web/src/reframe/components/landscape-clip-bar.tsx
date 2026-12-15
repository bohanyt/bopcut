"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { ElementRef } from "@/timeline/types";
import { askedRecordings, clipIds, fillUpdates, landscapeOffer, offerStands } from "../landscape-offer";
import { useSplitLayoutRequest } from "./split-layout-dialog";

type Offer = { timeline: string; clip: ElementRef; mediaId: string };

/**
 * A quiet bar below the preview when a landscape clip lands in a vertical frame (#1727): Fill the frame,
 * Game + facecam (the split-layout dialog) or Keep bars. Once per recording in each project, kept in
 * this browser; it goes when the clip is moved, sized, locked or deleted. Clips already on a timeline
 * when it is first opened are not new.
 */
export function LandscapeClipBar() {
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
	// The clips each timeline had when last looked at, to tell the ones that came in since.
	const seen = useRef(new Map<string, Set<string>>());
	const [offer, setOffer] = useState<Offer | null>(null);
	const timeline = projectId && scene ? `${projectId}/${scene.id}` : null;

	useEffect(() => {
		if (!projectId || !scene || !timeline) return;
		const before = seen.current.get(timeline);
		seen.current.set(timeline, clipIds(scene.tracks));
		if (!before) return;
		const found = landscapeOffer({ before, tracks: scene.tracks, assets, canvas, asked: (mediaId) => askedRecordings.has(projectId, mediaId) });
		if (!found) return;
		askedRecordings.add(projectId, found.mediaId);
		setOffer({ timeline, ...found });
	}, [projectId, scene, timeline, assets, canvas]);

	const stands = !!offer && !!scene && offer.timeline === timeline && offerStands({ tracks: scene.tracks, clip: offer.clip, canvas });
	useEffect(() => {
		if (offer && !stands) setOffer(null);
	}, [offer, stands]);

	const fill = () => {
		if (!offer || !scene) return;
		const updates = fillUpdates({ tracks: scene.tracks, mediaId: offer.mediaId, asset: assets.find(({ id }) => id === offer.mediaId) ?? null, canvas });
		if (updates.length) editor.timeline.updateElements({ updates });
		setOffer(null);
	};
	const split = () => {
		if (!offer) return;
		useSplitLayoutRequest.setState({ clip: offer.clip });
		setOffer(null);
	};

	return (
		<>
			{/* Always mounted: a live region that comes with its text is often not read out. */}
			<span role="status" aria-live="polite" className="sr-only" data-landscape-status="">
				{stands ? t("landscapeBar.wider") : ""}
			</span>
			{stands && (
				<div
					role="group"
					aria-label={t("landscapeBar.wider")}
					className="flex flex-wrap items-center gap-2 border-t px-3 py-2 text-sm"
					data-landscape-bar=""
				>
					<span className="text-muted-foreground mr-auto">{t("landscapeBar.wider")}</span>
					<Button type="button" variant="outline" size="sm" onClick={fill} data-landscape-action="fill">
						{t("landscapeBar.fill")}
					</Button>
					<Button type="button" variant="outline" size="sm" onClick={split} data-landscape-action="split">
						{t("landscapeBar.split")}
					</Button>
					<Button type="button" variant="ghost" size="sm" onClick={() => setOffer(null)} data-landscape-action="keep">
						{t("landscapeBar.keep")}
					</Button>
				</div>
			)}
		</>
	);
}
