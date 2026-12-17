"use client";

import { Delete02Icon, Edit03Icon, MoreHorizontalIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/i18n/provider";
import type { createTranslator } from "@/i18n/translate";
import { TEMPLATE_LIMITS } from "../file";
import { deleteOwn, ownStrip, renameOwn, saveOwn } from "../own";
import type { TemplateHead } from "../own-types";
import { STRIP_BACKGROUND, STRIP_FRAMES } from "../strip-look";

/** The middle moment of its strip, whole, whatever the shape of the card; its name when it has none. */
export function OwnTemplatePicture({ head }: { head: TemplateHead }) {
	const strip = ownStrip(head);
	const { width, height } = head.frame;
	return (
		<div className="flex size-full items-center justify-center overflow-hidden" style={{ backgroundColor: STRIP_BACKGROUND }}>
			{strip ? (
				<div className="relative max-h-full max-w-full overflow-hidden" style={{ aspectRatio: `${width} / ${height}`, ...(width >= height ? { width: "100%" } : { height: "100%" }) }}>
					<img
						src={strip} alt="" loading="lazy" decoding="async" draggable={false} className="absolute inset-y-0 left-0 h-full max-w-none"
						style={{ width: `${STRIP_FRAMES * 100}%`, transform: `translateX(-${((STRIP_FRAMES / 2) * 100) / STRIP_FRAMES}%)` }}
					/>
				</div>
			) : <span className="line-clamp-3 px-2 text-center text-xs text-white">{head.name}</span>}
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

/** Rename and Delete, on the picture's corner: shown on hover and focus, always on touch. */
export function OwnTemplateMenu({ head }: { head: TemplateHead }) {
	const { t } = useI18n();
	const [name, setName] = useState<string | null>(null);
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
					<DropdownMenuItem variant="destructive" icon={<HugeiconsIcon icon={Delete02Icon} />} onSelect={() => void deleteTemplate(head, t)}>{t("common.delete")}</DropdownMenuItem>
				</DropdownMenuContent>
			</DropdownMenu>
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
