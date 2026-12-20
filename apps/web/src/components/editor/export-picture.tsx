"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import { Copy, Download } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useEditor } from "@/editor/use-editor";
import { localizeErrorDetail } from "@/i18n/error-details";
import { useI18n } from "@/i18n/provider";
import { downloadBlob } from "@/utils/browser";
import type { MediaTime } from "@/wasm";

/**
 * The Export panel on a scene that is one still picture (export/still-picture): Save PNG, Copy picture, or the
 * video settings after all. `children`: what to look at first, and the credits it needs.
 */
export function ExportPicture({ canvas, fileName, span, onAsVideo, onSaved, children }: {
	canvas: { width: number; height: number };
	fileName: string;
	/** When all of its clips show. */
	span: { from: MediaTime; to: MediaTime };
	onAsVideo: () => void;
	/** The picture was handed to the browser. */
	onSaved: () => void;
	children?: ReactNode;
}) {
	const { t } = useI18n();
	const editor = useEditor();
	const [busy, setBusy] = useState(false);
	const save = useRef<HTMLButtonElement>(null);
	useEffect(() => {
		save.current?.focus();
	}, []);

	/** The frame at the playhead, as the preview shows it, or one with every clip when the playhead is not on them. */
	const moment = () => {
		const at = editor.playback.getCurrentTime();
		return at >= span.from && at < span.to ? at : span.from;
	};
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
			const picture = await editor.renderer.createSnapshot({ time: moment() });
			if (picture.success) downloadBlob({ blob: picture.blob, filename: fileName });
			return picture;
		}, t("preview.saveSnapshotFailed"));
		if (!done) return;
		toast.success(t("export.picture.saved", { file: fileName }));
		onSaved();
	};
	const copyPicture = async () => {
		if (await run(() => editor.renderer.copySnapshot({ time: moment() }), t("preview.copySnapshotFailed"))) toast.success(t("export.picture.copied"));
	};

	return (
		<>
			<div className="flex shrink-0 items-center border-b p-3">
				<h3 className="text-sm font-medium">{t("export.picture.title")}</h3>
			</div>
			<div className="flex min-h-0 flex-col overflow-y-auto" data-export-picture="">
				{children}
				<div className="flex flex-col gap-3 p-3">
					<p className="text-muted-foreground text-xs">{t("export.picture.detail", { width: canvas.width, height: canvas.height })}</p>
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
