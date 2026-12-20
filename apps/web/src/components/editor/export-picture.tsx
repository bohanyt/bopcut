"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import { Copy, Download } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { useEditor } from "@/editor/use-editor";
import { localizeErrorDetail } from "@/i18n/error-details";
import { useI18n } from "@/i18n/provider";
import { downloadBlob } from "@/utils/browser";
import { pictureMoment, type PictureSpan } from "@/export/still-picture";

/**
 * The Export panel on a scene saved as one picture (export/still-picture): Save PNG, Copy picture, or the video
 * settings after all. `children`: what to look at first.
 */
export function ExportPicture({ canvas, fileName, span, note, onAsVideo, onSaved, children }: {
	canvas: { width: number; height: number };
	fileName: string;
	span: PictureSpan;
	/** Something to know before saving. */
	note?: string;
	onAsVideo: () => void;
	/** The picture was handed to the browser. */
	onSaved: () => void;
	children?: ReactNode;
}) {
	const { t } = useI18n();
	const editor = useEditor();
	const [busy, setBusy] = useState(false);
	/** Without the canvas background: for laying the picture over something else. */
	const [transparent, setTransparent] = useState(false);
	const save = useRef<HTMLButtonElement>(null);
	useEffect(() => {
		save.current?.focus();
	}, []);

	const moment = () => pictureMoment(span, editor.playback.getCurrentTime());
	const run = async (make: () => Promise<{ success: boolean; error?: string }>, failed: string) => {
		setBusy(true);
		try {
			const result = await make();
			if (!result.success) toast.error(failed, { description: result.error ? localizeErrorDetail(result.error, t) : t("common.tryAgain") });
			return result.success;
		} finally {
			setBusy(false);
		}
	};
	const savePicture = async () => {
		const done = await run(async () => {
			const picture = await editor.renderer.createSnapshot({ time: moment(), transparent });
			if (picture.success) downloadBlob({ blob: picture.blob, filename: fileName });
			return picture;
		}, t("preview.saveSnapshotFailed"));
		if (!done) return;
		toast.success(t("export.picture.saved", { file: fileName }));
		onSaved();
	};
	const copyPicture = async () => {
		if (await run(() => editor.renderer.copySnapshot({ time: moment(), transparent }), t("preview.copySnapshotFailed"))) toast.success(t("export.picture.copied"));
	};

	return (
		<>
			<div className="flex shrink-0 items-center border-b p-3">
				<h3 className="text-sm font-medium">{t("export.picture.title")}</h3>
			</div>
			<div className="flex min-h-0 flex-col overflow-y-auto" data-export-picture="">
				{children}
				<div className="flex flex-col gap-3 p-3">
					<p className="text-muted-foreground text-xs">{t(transparent ? "export.picture.detailTransparent" : "export.picture.detail", { width: canvas.width, height: canvas.height })}</p>
					{note && <p className="text-xs">{note}</p>}
					<div className="flex items-center space-x-2">
						<Checkbox id="picture-transparent" checked={transparent} onCheckedChange={(checked) => setTransparent(!!checked)} />
						<Label htmlFor="picture-transparent">{t("export.picture.transparent")}</Label>
					</div>
					<Button ref={save} className="w-full gap-2" disabled={busy} onClick={() => void savePicture()}>
						<Download className="size-4" />
						{t("export.picture.save")}
					</Button>
					<Button variant="outline" className="w-full gap-2" disabled={busy} onClick={() => void copyPicture()}>
						<Copy className="size-4" />
						{t("export.picture.copy")}
					</Button>
					<Button variant="link" className="h-auto w-full whitespace-normal py-1 text-xs" onClick={onAsVideo}>
						{t("export.picture.asVideo")}
					</Button>
				</div>
			</div>
		</>
	);
}
