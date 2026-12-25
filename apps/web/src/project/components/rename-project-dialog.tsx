import { useI18n } from "@/i18n/provider";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogBody,
	DialogContent,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useState } from "react";
import { Label } from "@/components/ui/label";

export function RenameProjectDialog({
	isOpen,
	onOpenChange,
	onConfirm,
	projectName,
}: {
	isOpen: boolean;
	onOpenChange: (open: boolean) => void;
	onConfirm: (newName: string) => void;
	projectName: string;
}) {
	const { t } = useI18n();
	const [name, setName] = useState(projectName);
	// Opened from outside, the dialog does not report it itself: each opening starts from the name now.
	const [wasOpen, setWasOpen] = useState(isOpen);
	if (isOpen !== wasOpen) {
		setWasOpen(isOpen);
		if (isOpen) setName(projectName);
	}

	return (
		<Dialog open={isOpen} onOpenChange={onOpenChange}>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>{t("projects.renameProject")}</DialogTitle>
				</DialogHeader>

				<DialogBody className="gap-3">
					<Label>{t("projects.newName")}</Label>
					<Input
						value={name}
						onChange={(e) => setName(e.target.value)}
						onKeyDown={(e) => {
							if (e.key === "Enter" && !e.nativeEvent.isComposing) {
								e.preventDefault();
								if (name.trim()) onConfirm(name.trim());
							}
						}}
						placeholder={t("projects.enterName")}
					/>
				</DialogBody>

				<DialogFooter>
					<Button
						variant="outline"
						onClick={(e) => {
							e.preventDefault();
							e.stopPropagation();
							onOpenChange(false);
						}}
					>
						{t("common.cancel")}
					</Button>
					{/* A name of only spaces would leave the card without a title. */}
					<Button disabled={!name.trim()} onClick={() => onConfirm(name.trim())}>{t("common.rename")}</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
