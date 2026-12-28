"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Section, SectionContent, SectionField, SectionFields, SectionHeader, SectionTitle } from "@/components/section";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { heldFromVideo } from "@/editing/held-from-video";
import { useEditor } from "@/editor/use-editor";
import { localizeErrorDetail } from "@/i18n/error-details";
import { useI18n } from "@/i18n/provider";
import { heldCurve, heldSeconds } from "@/rendering/held";
import type { TimelineElement } from "@/timeline";

/**
 * Held by hand, from a video: shown once the movement "From a video" is chosen. The person picks one of the
 * project's videos; its camera movement is measured and kept with the clip, so the video is not needed afterwards.
 */
export function HeldFromVideo({ element, trackId }: { element: TimelineElement; trackId: string }) {
	const { t } = useI18n();
	const editor = useEditor();
	const [picked, setPicked] = useState<string>();
	const [busy, setBusy] = useState(false);
	const section = useRef<HTMLDivElement>(null);
	const shown = element.params["held.like"] === "video", was = useRef({ id: element.id, shown });
	useEffect(() => {
		// Just chosen: the list comes below the sliders, often out of sight.
		if (shown && was.current.id === element.id && !was.current.shown) section.current?.scrollIntoView({ block: "nearest" });
		was.current = { id: element.id, shown };
	}, [element.id, shown]);
	if (!shown) return null;
	const videos = editor.media.getAssets().filter((asset) => asset.type === "video");
	const mediaId = videos.some(({ id }) => id === picked) ? picked : videos[0]?.id;
	const kept = typeof element.params["held.curve"] === "string" ? heldCurve(element.params["held.curve"]) : null;
	const take = async () => {
		const video = videos.find(({ id }) => id === mediaId);
		if (!video || busy) return;
		setBusy(true);
		try {
			await heldFromVideo({ editor, clip: { trackId, elementId: element.id }, mediaId: video.id, failed: t("held.failed") });
			toast.success(t("held.taken", { name: video.name }));
		} catch (error) {
			toast.error(t("held.failed"), { description: error instanceof Error ? localizeErrorDetail(error.message, t) : undefined });
		} finally {
			setBusy(false);
		}
	};
	return (
		<div ref={section} className="border-t">
		<Section sectionKey={`${element.id}:held-video`}>
			<SectionHeader>
				<SectionTitle>{t("held.fromVideo")}</SectionTitle>
			</SectionHeader>
			<SectionContent>
				<SectionFields>
					<p className="text-muted-foreground text-xs break-words">{kept ? t("held.kept", { name: kept.from?.name ?? t("held.video"), seconds: heldSeconds(kept).toFixed(1) }) : t("held.none")}</p>
					{videos.length > 0 && mediaId ? (
						<SectionField label={t("held.video")}>
							<Select value={mediaId} onValueChange={setPicked}>
								<SelectTrigger className="w-full" aria-label={t("held.video")} data-held-video>
									<SelectValue>{videos.find(({ id }) => id === mediaId)?.name}</SelectValue>
								</SelectTrigger>
								<SelectContent>
									{videos.map(({ id, name }) => <SelectItem key={id} value={id}>{name}</SelectItem>)}
								</SelectContent>
							</Select>
							<Button variant="outline" size="sm" className="h-7 self-start" disabled={busy} onClick={take} data-held-take>
								{busy ? t("held.taking") : t("held.take")}
							</Button>
						</SectionField>
					) : (
						<p className="text-muted-foreground text-xs">{t("held.noVideos")}</p>
					)}
				</SectionFields>
			</SectionContent>
		</Section>
		</div>
	);
}
