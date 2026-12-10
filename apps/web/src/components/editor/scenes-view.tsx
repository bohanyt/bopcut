"use client";

import { localizeErrorDetail } from "@/i18n/error-details";

import { useI18n } from "@/i18n/provider";
import {
	Sheet,
	SheetContent,
	SheetDescription,
	SheetHeader,
	SheetTitle,
	SheetTrigger,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Check, ListCheck, Trash2 } from "lucide-react";
import { cn } from "@/utils/ui";
import { useState } from "react";
import {
	Dialog,
	DialogContent,
	DialogHeader,
	DialogTitle,
	DialogDescription,
	DialogFooter,
	DialogTrigger,
} from "@/components/ui/dialog";
import { canDeleteScene } from "@/timeline/scenes";
import { getUserScenes } from "@/timeline/compound";
import { toast } from "sonner";
import { useEditor } from "@/editor/use-editor";

export function ScenesView({ children }: { children: React.ReactNode }) {
	const { t } = useI18n();
	const editor = useEditor();
	const allScenes = editor.scenes.getScenes();
	// Compound clip content is entered from the timeline, not picked here.
	const scenes = getUserScenes({ scenes: allScenes });
	const currentScene = editor.scenes.getActiveScene();
	const [isSelectMode, setIsSelectMode] = useState(false);
	const [selectedScenes, setSelectedScenes] = useState<Set<string>>(new Set());

	const handleSceneSwitch = async (sceneId: string) => {
		if (isSelectMode) {
			toggleSceneSelection({ sceneId });
			return;
		}

		try {
			await editor.scenes.switchToScene({ sceneId });
		} catch (error) {
			console.error("Failed to switch scene:", error);
		}
	};

	const toggleSceneSelection = ({ sceneId }: { sceneId: string }) => {
		setSelectedScenes((prev) => {
			const newSet = new Set(prev);
			if (newSet.has(sceneId)) {
				newSet.delete(sceneId);
			} else {
				newSet.add(sceneId);
			}
			return newSet;
		});
	};

	const handleSelectMode = () => {
		setIsSelectMode(!isSelectMode);
		setSelectedScenes(new Set());
	};

	const handleDeleteSelected = async () => {
		// One step: one Undo brings back every scene deleted here. Delete is off while one of them cannot go.
		try {
			await editor.scenes.deleteScenes({
				sceneIds: [...selectedScenes].filter((sceneId) => scenes.some((scene) => scene.id === sceneId)),
			});
		} catch (error) {
			console.error("Failed to delete scenes:", error);
			toast.error(error instanceof Error && error.message ? localizeErrorDetail(error.message, t) : t("timeline.sceneDeleteFailed"));
		}
		setSelectedScenes(new Set());
		setIsSelectMode(false);
	};

	// Why the selected scenes cannot be deleted (the main scene, or one a compound clip uses), or null.
	const blockedReason = (() => {
		for (const scene of scenes) {
			if (!selectedScenes.has(scene.id)) continue;
			const { canDelete, reason } = canDeleteScene({ scene, scenes: allScenes });
			if (!canDelete) return reason ? localizeErrorDetail(reason, t) : t("timeline.sceneDeleteFailed");
		}
		return null;
	})();
	const deleteDisabled = selectedScenes.size === 0 || blockedReason !== null;

	return (
		<Sheet>
			<SheetTrigger asChild>{children}</SheetTrigger>
			<SheetContent>
				<SheetHeader>
					<SheetTitle>
						{isSelectMode ? t("timeline.selectScenes", { count: selectedScenes.size }) : t("timeline.scenes")}
					</SheetTitle>
					<SheetDescription>
						{isSelectMode
							? t("timeline.selectScenesToDelete")
							: t("timeline.switchScenes")}
					</SheetDescription>
				</SheetHeader>
				<div className="flex flex-col gap-4 py-4">
					<div className="flex items-center gap-2">
						<Button
							className="rounded-md"
							variant={isSelectMode ? "default" : "outline"}
							size="sm"
							onClick={handleSelectMode}
						>
							<ListCheck />
							{isSelectMode ? t("common.cancel") : t("common.select")}
						</Button>
						{isSelectMode && (
							<DeleteDialog
								count={selectedScenes.size}
								onDelete={handleDeleteSelected}
								disabled={deleteDisabled}
								trigger={
									<Button
										className="rounded-md"
										variant="destructive"
										disabled={deleteDisabled}
										size="sm"
									>
										<Trash2 />
										{t("timeline.deleteSceneCount", { count: selectedScenes.size })}
									</Button>
								}
							/>
						)}
					</div>
					{isSelectMode && blockedReason && (
						<p className="text-muted-foreground -mt-2 text-xs">{blockedReason}</p>
					)}
					{scenes.length === 0 ? (
						<div className="text-muted-foreground text-sm">
							{t("timeline.emptyScenes")}
						</div>
					) : (
						<div className="space-y-2">
							{scenes.map((scene) => (
								<Button
									key={scene.id}
									variant="outline"
									className={cn(
										"w-full justify-between font-normal",
										currentScene?.id === scene.id &&
											!isSelectMode &&
											"border-primary !text-primary",
										isSelectMode &&
											selectedScenes.has(scene.id) &&
											"bg-accent border-foreground/30",
									)}
									onClick={() => handleSceneSwitch(scene.id)}
								>
									<span>{scene.name}</span>
									<div className="flex items-center gap-2">
										{((isSelectMode && selectedScenes.has(scene.id)) ||
											(!isSelectMode && currentScene?.id === scene.id)) && (
											<Check className="size-4" />
										)}
									</div>
								</Button>
							))}
						</div>
					)}
				</div>
			</SheetContent>
		</Sheet>
	);
}

function DeleteDialog({
	count,
	onDelete,
	disabled,
	trigger,
}: {
	count: number;
	onDelete: () => void;
	disabled?: boolean;
	trigger: React.ReactNode;
}) {
	const { t } = useI18n();
	const [open, setOpen] = useState(false);

	const handleDelete = () => {
		onDelete();
		setOpen(false);
	};

	return (
		<Dialog open={open} onOpenChange={setOpen}>
			<DialogTrigger asChild>{trigger}</DialogTrigger>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>{t("timeline.deleteScenes")}</DialogTitle>
					<DialogDescription>
						{t(count === 1 ? "timeline.deleteOneSceneConfirm" : "timeline.deleteManyScenesConfirm", { count })}
					</DialogDescription>
				</DialogHeader>
				<DialogFooter>
					<Button variant="outline" onClick={() => setOpen(false)}>
						{t("common.cancel")}
					</Button>
					<Button
						variant="destructive"
						onClick={handleDelete}
						disabled={disabled}
					>
						{t("common.delete")}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
