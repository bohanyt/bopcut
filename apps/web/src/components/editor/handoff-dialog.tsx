"use client";

import { type RefObject, useState } from "react";
import { toast } from "sonner";
import { useEditor } from "@/editor/use-editor";
import { EDITOR_TARGETS, type EditorTarget, type HandoffLeft } from "@/export/editor-targets";
import { localizeErrorDetail } from "@/i18n/error-details";
import { useI18n } from "@/i18n/provider";
import { downloadBlob } from "@/utils/browser";
import { Button } from "../ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { Spinner } from "../ui/spinner";

const EDITOR_NAMES: Record<EditorTarget, string> = { premiere: "Premiere Pro", resolve: "DaVinci Resolve" };
type Saved = { target: EditorTarget; fileName: string; left: HandoffLeft[]; srt: string | null };

export function HandoffDialog({ onClose, returnFocusTo }: { onClose: () => void; returnFocusTo: RefObject<HTMLButtonElement | null> }) {
	return (
		<Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
			<DialogContent onCloseAutoFocus={(event) => { event.preventDefault(); returnFocusTo.current?.focus(); }}>
				<HandoffSteps onClose={onClose} />
			</DialogContent>
		</Dialog>
	);
}

/** The timeline as a file for Premiere Pro or DaVinci Resolve, then what is not in it. */
export function HandoffSteps({ onClose }: { onClose: () => void }) {
	const { t } = useI18n();
	const editor = useEditor();
	const [making, setMaking] = useState<EditorTarget | null>(null);
	const [saved, setSaved] = useState<Saved | null>(null);

	const make = async (target: EditorTarget) => {
		const id = editor.project.getActive()?.metadata.id;
		if (!id || making) return;
		setMaking(target);
		try {
			// The server reads the timeline from disk.
			if (!(await editor.project.saveCurrentProject())) throw new Error(editor.save.getLastError(id) ?? "");
			const response = await fetch(`/api/storage/projects/${encodeURIComponent(id)}/editor-timeline?for=${target}`);
			const answer = (await response.json().catch(() => null)) as (Omit<Saved, "target"> & { xml: string; error?: string }) | null;
			if (!response.ok || !answer) throw new Error(answer?.error ?? "");
			downloadBlob({ blob: new Blob([answer.xml], { type: "application/xml" }), filename: `${answer.fileName}.xml` });
			setSaved({ target, fileName: answer.fileName, left: answer.left, srt: answer.srt });
		} catch (error) {
			toast.error(t("handoff.failed"), { description: localizeErrorDetail(error instanceof Error ? error.message : "", t) || t("common.tryAgain") });
		} finally {
			setMaking(null);
		}
	};

	return (
		<>
			<DialogHeader>
				<DialogTitle>{t("handoff.title")}</DialogTitle>
			</DialogHeader>
			<DialogBody>
				{saved ? (
					<div className="flex flex-col gap-3 text-sm" role="status" data-handoff="saved">
						<p className="break-words">
							{t("handoff.saved", { file: `${saved.fileName}.xml` })}. {t(`handoff.next.${saved.target}`)}
						</p>
						{saved.left.length === 0 ? <p className="text-muted-foreground">{t("handoff.leftNone")}</p> : (
							<div>
								<p>{t("handoff.left")}</p>
								<ul className="text-muted-foreground mt-1 flex max-h-56 list-disc flex-col gap-1 overflow-y-auto pl-5">
									{saved.left.map(({ reason, count, names }) => (
										<li key={reason} title={names.join(", ")}>{t(`handoff.reason.${reason}`)}{count > 1 && ` (${count})`}</li>
									))}
								</ul>
							</div>
						)}
					</div>
				) : <DialogDescription>{t("handoff.body")}</DialogDescription>}
			</DialogBody>
			<DialogFooter>
				{saved?.srt && (
					<Button variant="outline" data-handoff="srt" onClick={() => downloadBlob({ blob: new Blob([saved.srt ?? ""], { type: "application/x-subrip" }), filename: `${saved.fileName}.srt` })}>
						{t("handoff.srt")}
					</Button>
				)}
				{saved ? <Button onClick={onClose}>{t("common.close")}</Button> : EDITOR_TARGETS.map((target) => (
					<Button key={target} variant="outline" data-handoff={target} disabled={making !== null} onClick={() => void make(target)}>
						{making === target && <Spinner />}
						{EDITOR_NAMES[target]}
					</Button>
				))}
			</DialogFooter>
		</>
	);
}
