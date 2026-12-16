"use client";

// Open in Blender in the 3D tab (the clip menu has it too). Shown only when the server can open Blender on this
// computer (see editing/open-in-blender).
import { LinkSquare02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { loadBlender, openInBlender, useBlender } from "../open-in-blender";

export function OpenInBlenderButton({ mediaId }: { mediaId: string }) {
	const { t } = useI18n();
	const editor = useEditor();
	const available = useBlender((state) => state.available);
	useEffect(() => void loadBlender(), []);
	if (!available) return null;
	return (
		<div className="px-3.5 pt-3">
			<Button variant="outline" size="sm" className="w-full" data-open-in-blender onClick={() => void openInBlender({ editor, mediaId })}>
				<HugeiconsIcon icon={LinkSquare02Icon} />
				{t("blender.open")}
			</Button>
		</div>
	);
}
