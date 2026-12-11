"use client";

import { HugeiconsIcon } from "@hugeicons/react";
import { FaceIdIcon, LayoutTwoRowIcon } from "@hugeicons/core-free-icons";
import { Section, SectionContent, SectionHeader, SectionTitle } from "@/components/section";
import { Button } from "@/components/ui/button";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { useFacePick } from "@/reframe/components/face-pick";
import { useSplitLayoutRequest } from "@/reframe/components/split-layout-dialog";

/**
 * At the top of a video clip's Transform: split it into game and facecam, and follow the face. The same
 * requests as the clip's right-click menu, where they were the only way in. A locked clip's properties
 * are inert, so these are too.
 */
export function VideoLayoutRow({ trackId, elementId }: { trackId: string; elementId: string }) {
	const { t } = useI18n();
	const editor = useEditor();
	const clip = { trackId, elementId };
	return (
		<Section sectionKey="video-layout">
			<SectionHeader>
				<SectionTitle>{t("properties.layout")}</SectionTitle>
			</SectionHeader>
			<SectionContent>
				<div className="flex flex-wrap gap-2">
					<Button variant="outline" size="sm" data-layout-action="split" onClick={() => useSplitLayoutRequest.setState({ clip })}>
						<HugeiconsIcon icon={LayoutTwoRowIcon} className="size-4" />
						{t("reframe.menu")}
					</Button>
					<Button
						variant="outline"
						size="sm"
						data-layout-action="follow"
						onClick={() => {
							// The click goes to the frame on screen.
							editor.playback.pause();
							useFacePick.setState({ clip });
						}}
					>
						<HugeiconsIcon icon={FaceIdIcon} className="size-4" />
						{t("reframe.followMenu")}
					</Button>
				</div>
			</SectionContent>
		</Section>
	);
}
