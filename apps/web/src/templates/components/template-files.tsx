"use client";

import { UploadIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type DragEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useEditor } from "@/editor/use-editor";
import { localizeErrorDetail } from "@/i18n/error-details";
import { useI18n } from "@/i18n/provider";
import { addTemplateFile, type SameName } from "../add-file";
import { missingFontsText } from "../missing-fonts";

/**
 * Template files for the panel: `pick` opens the file dialog, `dropProps` take files dropped on it, and `parts` is
 * what this shows itself. `onAdded` is called once something was added.
 */
export function useTemplateFiles(onAdded: () => void): { pick: () => void; dropProps: object; parts: ReactNode } {
	const { t } = useI18n();
	const editor = useEditor();
	const input = useRef<HTMLInputElement>(null);
	/** Files still to add, one after another: more can come while one waits for an answer. Null while none is added. */
	const queue = useRef<File[] | null>(null);
	const [over, setOver] = useState(false);
	const [asked, setAsked] = useState<{ name: string; answer: (choice: SameName) => void } | null>(null);
	const waiting = useRef<((choice: SameName) => void) | null>(null);
	const closed = useRef(false);
	// The panel closed on a question: that file stays out, and so do those after it that would need one.
	useEffect(() => {
		closed.current = false;
		return () => {
			closed.current = true;
			waiting.current?.(null);
		};
	}, []);

	const ask = (name: string) => new Promise<SameName>((resolve) => {
		if (closed.current) return resolve(null);
		const answer = (choice: SameName) => {
			waiting.current = null;
			setAsked(null);
			resolve(choice);
		};
		waiting.current = answer;
		setAsked({ name, answer });
	});
	const add = async (files: readonly File[]) => {
		if (queue.current) {
			queue.current.push(...files);
			return;
		}
		const waits = [...files];
		queue.current = waits;
		let added = false;
		for (let file = waits.shift(); file; file = waits.shift()) {
			try {
				const done = await addTemplateFile(file, ask);
				if (!done) continue;
				added = true;
				const { head, known } = done;
				toast.success(t(known ? "template.known" : "template.added", { name: head.name }), { description: await missingFontsText(head.fonts, t) });
			} catch (error) {
				toast.error(t("template.badFile", { file: file.name, reason: localizeErrorDetail(error instanceof Error ? error.message : String(error), t) }));
			}
		}
		queue.current = null;
		if (added) onAdded();
	};

	const takes = ({ dataTransfer }: DragEvent) => dataTransfer.types.includes("Files") && !editor.timeline.dragSource.isActive();
	return {
		pick: () => input.current?.click(),
		dropProps: {
			onDragOver: (event: DragEvent) => {
				if (!takes(event)) return;
				event.preventDefault();
				setOver(true);
			},
			onDragLeave: (event: DragEvent<HTMLElement>) => {
				if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
			},
			onDrop: (event: DragEvent) => {
				setOver(false);
				if (!takes(event)) return;
				event.preventDefault();
				void add([...event.dataTransfer.files]);
			},
		},
		parts: (
			<>
				<input
					ref={input}
					type="file"
					accept=".json,application/json"
					multiple
					hidden
					data-template-files
					onChange={(event) => {
						const files = [...(event.target.files ?? [])];
						event.target.value = "";
						void add(files);
					}}
				/>
				{over && (
					<div className="bg-background/90 border-primary pointer-events-none absolute inset-1 z-10 flex flex-col items-center justify-center gap-2 rounded-md border-2 border-dashed text-sm" data-template-drop>
						<HugeiconsIcon icon={UploadIcon} className="size-6" />
						{t("template.addFile")}
					</div>
				)}
				{asked && <SameNameDialog {...asked} />}
			</>
		),
	};
}

/** Another design has the name of the file that is added. */
function SameNameDialog({ name, answer }: { name: string; answer: (choice: SameName) => void }) {
	const { t } = useI18n();
	return (
		<Dialog open onOpenChange={(open) => { if (!open) answer(null); }}>
			<DialogContent className="sm:max-w-sm" data-template-same-name>
				<DialogHeader><DialogTitle>{t("template.exists", { name })}</DialogTitle></DialogHeader>
				<DialogFooter>
					<Button variant="outline" onClick={() => answer(null)}>{t("common.cancel")}</Button>
					<Button variant="outline" onClick={() => answer("replace")}>{t("template.replace")}</Button>
					<Button onClick={() => answer("new")}>{t("template.saveNew")}</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
