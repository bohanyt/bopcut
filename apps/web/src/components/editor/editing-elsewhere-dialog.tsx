"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { useOpenTabs } from "@/agent/open-tabs";
import { editHere } from "@/agent/editing-client";
import { leaveSheetEntry } from "./phone-sheet";

/**
 * Shown over the editor while another tab, window or device edits the open project (one editor per
 * project: agent/editing-client.ts). This tab saves nothing meanwhile; **Edit here** takes over.
 */
export function EditingElsewhereDialog() {
	const { t } = useI18n();
	const editor = useEditor();
	const router = useRouter();
	const projectId = useEditor((e) => e.project.getActiveOrNull()?.metadata.id ?? null);
	const viewOnly = useOpenTabs((state) => state.viewOnly);
	const [taking, setTaking] = useState(false);
	// The other tab said it has edits it cannot save.
	const [unsaved, setUnsaved] = useState(false);
	if (!projectId || viewOnly !== projectId) return null;

	const back = async () => {
		router.prefetch("/");
		// The phone's open sheet takes its history entry off first (see leaveSheetEntry).
		await leaveSheetEntry();
		editor.project.closeProject();
		router.push("/");
	};
	const take = async () => {
		if (taking) return;
		setTaking(true);
		// On success the page loads again and this dialog is gone with it.
		const result = await editHere({ projectId, force: unsaved });
		if (result === "taken") return;
		setTaking(false);
		if (result === "unsaved") return setUnsaved(true);
		toast.error(t("editingElsewhere.failed"));
	};

	return (
		<Dialog open={true} onOpenChange={(open) => { if (!open) back(); }}>
			<DialogContent
				className="sm:max-w-md"
				data-editing-elsewhere=""
				// Only its buttons close it: the phone's Back closes the sheet under it instead (see phone-sheet).
				data-keeps-on-escape=""
				onPointerDownOutside={(event) => event.preventDefault()}
				onInteractOutside={(event) => event.preventDefault()}
				onEscapeKeyDown={(event) => event.preventDefault()}
			>
				<DialogHeader>
					<DialogTitle className="pr-8">{t("editingElsewhere.title")}</DialogTitle>
					<DialogDescription>{t("editingElsewhere.detail")}</DialogDescription>
					{unsaved && <p role="alert" className="text-destructive text-sm">{t("editingElsewhere.unsaved")}</p>}
				</DialogHeader>
				<DialogFooter>
					<Button variant="outline" onClick={back} disabled={taking}>{t("projects.backToProjects")}</Button>
					<Button variant={unsaved ? "destructive" : "default"} onClick={() => void take()} disabled={taking}>
						{t(taking ? "editingElsewhere.taking" : unsaved ? "editingElsewhere.takeAnyway" : "editingElsewhere.take")}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
