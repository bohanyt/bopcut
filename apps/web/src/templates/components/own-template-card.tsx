"use client";

import { Delete02Icon, Download01Icon, Edit03Icon, MoreHorizontalIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/i18n/provider";
import type { createTranslator } from "@/i18n/translate";
import { downloadUrl } from "@/utils/browser";
import { TEMPLATE_EXTENSION, TEMPLATE_LIMITS } from "../file";
import { deleteOwn, ownFileUrl, ownStrip, renameOwn, saveOwn } from "../own";
import type { TemplateHead } from "../own-types";
import { STRIP_BACKGROUND } from "../strip-look";
import { type Playing, StripPicture } from "./strip-picture";

/** Its strip, whole, whatever the shape of the card; its name when it has none. */
export function OwnTemplatePicture({ head, playing, onEnd }: { head: TemplateHead; playing: Playing; onEnd: () => void }) {
	const strip = ownStrip(head);
	return (
		<div className="flex size-full items-center justify-center overflow-hidden" style={{ backgroundColor: STRIP_BACKGROUND }}>
			{strip ? <StripPicture src={strip} frame={head.frame} timing={head} playing={playing} onEnd={onEnd} /> : <span className="line-clamp-3 px-2 text-center text-xs text-white">{head.name}</span>}
		</div>
	);
}

/** Deletes it at once; the message brings it back. The file is outside the editor's history. */
export async function deleteTemplate(head: TemplateHead, t: ReturnType<typeof createTranslator>): Promise<void> {
	const failed = (error: unknown) => {
		console.error("Template:", error);
		toast.error(t("template.actionFailed"));
	};
	try {
		const { file } = await deleteOwn(head.id);
		toast.success(t("template.deleted", { name: head.name }), {
			description: t("template.deleteHint"),
			action: { label: t("shortcuts.action.undo"), onClick: () => void saveOwn(file).catch(failed) },
		});
	} catch (error) {
		failed(error);
	}
}

/** Download, Rename and Delete, on the picture's corner: shown on hover and focus, always on touch. */
export function OwnTemplateMenu({ head }: { head: TemplateHead }) {
	const { t } = useI18n();
	const [name, setName] = useState<string | null>(null);
	const [sharing, setSharing] = useState(false);
	const download = () => downloadUrl({ url: ownFileUrl(head.id), filename: `${head.id}${TEMPLATE_EXTENSION}` });
	const rename = async (event: FormEvent) => {
		event.preventDefault();
		const wanted = name?.trim();
		if (!wanted) return;
		setName(null);
		if (wanted === head.name) return;
		await renameOwn(head.id, wanted).catch((error: unknown) => {
			console.error("Template:", error);
			toast.error(t("template.actionFailed"));
		});
	};
	return (
		<>
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<Button
						variant="background"
						size="icon"
						className="absolute top-1 right-1 size-6 opacity-0 group-hover/template:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 pointer-coarse:opacity-100"
						aria-label={t("template.options", { name: head.name })}
						data-template-options
					>
						<HugeiconsIcon icon={MoreHorizontalIcon} className="size-4" />
					</Button>
				</DropdownMenuTrigger>
				<DropdownMenuContent align="end">
					<DropdownMenuItem icon={<HugeiconsIcon icon={Edit03Icon} />} onSelect={() => setName(head.name)}>{t("common.rename")}</DropdownMenuItem>
					<DropdownMenuItem icon={<HugeiconsIcon icon={Download01Icon} />} onSelect={() => (head.pictures ? setSharing(true) : download())}>{t("template.download")}</DropdownMenuItem>
					<DropdownMenuItem variant="destructive" icon={<HugeiconsIcon icon={Delete02Icon} />} onSelect={() => void deleteTemplate(head, t)}>{t("common.delete")}</DropdownMenuItem>
				</DropdownMenuContent>
			</DropdownMenu>
			{sharing && <PicturesDialog onClose={() => setSharing(false)} onDownload={download} />}
			{name !== null && (
				<Dialog open onOpenChange={(open) => { if (!open) setName(null); }}>
					<DialogContent className="sm:max-w-sm">
						<DialogHeader><DialogTitle>{t("common.rename")}</DialogTitle></DialogHeader>
						<form className="contents" onSubmit={(event) => void rename(event)}>
							<DialogBody>
								<Input value={name} maxLength={TEMPLATE_LIMITS.name} aria-label={t("common.name")} autoFocus onFocus={(event) => event.target.select()} onChange={(event) => setName(event.target.value)} />
							</DialogBody>
							<DialogFooter>
								<Button type="button" variant="outline" onClick={() => setName(null)}>{t("common.cancel")}</Button>
								<Button type="submit" disabled={!name.trim()}>{t("common.rename")}</Button>
							</DialogFooter>
						</form>
					</DialogContent>
				</Dialog>
			)}
		</>
	);
}

/** Before a file with pictures leaves this computer: whether they may. */
export function PicturesDialog({ onClose, onDownload }: { onClose: () => void; onDownload: () => void }) {
	const { t } = useI18n();
	const [ok, setOk] = useState(false);
	return (
		<Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
			<DialogContent className="sm:max-w-sm" data-template-pictures>
				<DialogHeader>
					<DialogTitle>{t("template.download")}</DialogTitle>
					<DialogDescription>{t("template.picturesInside")}</DialogDescription>
				</DialogHeader>
				<DialogBody>
					<label className="flex items-center gap-2 text-sm">
						<Checkbox checked={ok} onCheckedChange={(checked) => setOk(checked === true)} />
						{t("template.picturesOk")}
					</label>
				</DialogBody>
				<DialogFooter>
					<Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
					<Button disabled={!ok} onClick={() => { onDownload(); onClose(); }}>{t("template.download")}</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
