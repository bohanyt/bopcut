"use client";

import { useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { AiMagicIcon, FilmRoll01Icon, Scissor01Icon } from "@hugeicons/core-free-icons";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useI18n } from "@/i18n/provider";
import type { MessageKey } from "@/i18n/translate";
import { NEW_FRAMES, newFrameSize, rememberFrame, usualFrame, type NewFrame } from "@/project/new-frame";
import type { ProjectMode } from "@/project/types";
import { cn } from "@/utils/ui";

const MODES = [
	{ mode: "editing", icon: Scissor01Icon, title: "projectMode.editing", description: "projectMode.editingDescription", ready: true },
	{ mode: "creating", icon: FilmRoll01Icon, title: "projectMode.creating", description: "projectMode.creatingDescription", ready: true },
	{ mode: "generating", icon: AiMagicIcon, title: "projectMode.generating", description: "projectMode.generatingDescription", ready: false },
] as const satisfies readonly { mode: ProjectMode; icon: typeof Scissor01Icon; title: MessageKey; description: MessageKey; ready: boolean }[];

export const projectModeLabel = (mode: ProjectMode) => MODES.find((entry) => entry.mode === mode)!.title;

const FRAME_LABELS = {
	"9:16": "projectMode.frameVertical",
	"16:9": "projectMode.frameWide",
	"1:1": "projectMode.frameSquare",
	match: "projectMode.frameMatch",
} as const satisfies Record<NewFrame, MessageKey>;

/** The frame's shape, small, with its name. */
function FrameLabel({ frame }: { frame: NewFrame }) {
	const { t } = useI18n();
	const size = newFrameSize(frame);
	return (
		<>
			{size && <span aria-hidden className="inline-block h-3.5 shrink-0 rounded-[2px] border border-current" style={{ aspectRatio: `${size.width} / ${size.height}` }} />}
			<span>{size ? `${t(FRAME_LABELS[frame])} ${frame}` : t(FRAME_LABELS[frame])}</span>
		</>
	);
}

/** Native radios: one Tab stop, and the arrow keys move through them. */
function FrameRow({ picked, onPick }: { picked: NewFrame | null; onPick: (frame: NewFrame) => void }) {
	const { t } = useI18n();
	return (
		<fieldset className="flex flex-col gap-2">
			<legend className="mb-2 text-sm font-medium">{t("projectMode.frame")}</legend>
			<div className="flex flex-wrap gap-2">
				{NEW_FRAMES.map((frame) => (
					<label
						key={frame}
						className={cn(
							"flex min-h-9 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm transition-colors hover:bg-accent pointer-coarse:min-h-11",
							"has-focus-visible:outline-2 has-focus-visible:outline-primary",
							picked === frame && "border-primary bg-accent",
						)}
					>
						<input type="radio" name="new-project-frame" value={frame} checked={picked === frame} onChange={() => onPick(frame)} className="sr-only" />
						<FrameLabel frame={frame} />
					</label>
				))}
			</div>
			<p className="text-muted-foreground text-xs">{t("projectMode.frameHint")}</p>
		</fieldset>
	);
}

/**
 * Asks what a project is for and, for a new one, its frame. A new project can also start without a
 * mode; a project's mode can be changed or cleared. Generating is shown but cannot be chosen yet.
 *
 * Each card shows the frame it starts with (the last one picked for that mode). Choosing a card makes
 * the project, so the frames come first.
 */
export function ProjectModeDialog({
	isOpen,
	onOpenChange,
	current,
	purpose,
	onChoose,
}: {
	isOpen: boolean;
	onOpenChange: (open: boolean) => void;
	/** The mode the project has now (only when changing one). */
	current?: ProjectMode | null;
	purpose: "new" | "change";
	onChoose: (mode: ProjectMode | null, frame: NewFrame) => void;
}) {
	const { t } = useI18n();
	const [picked, setPicked] = useState<NewFrame | null>(null);
	const [wasOpen, setWasOpen] = useState(isOpen);
	if (wasOpen !== isOpen) {
		setWasOpen(isOpen);
		setPicked(null);
	}
	const choose = (mode: ProjectMode | null) => {
		if (mode && picked && purpose === "new") rememberFrame(mode, picked);
		onChoose(mode, picked ?? usualFrame(mode));
	};
	return (
		<Dialog open={isOpen} onOpenChange={onOpenChange}>
			<DialogContent className="sm:max-w-2xl">
				<DialogHeader>
					<DialogTitle>{t(purpose === "new" ? "projectMode.newTitle" : "projectMode.changeTitle")}</DialogTitle>
					<DialogDescription>{t("projectMode.agentNote")}</DialogDescription>
				</DialogHeader>
				<DialogBody className="gap-4">
					{purpose === "new" && <FrameRow picked={picked} onPick={setPicked} />}
					<div className="grid gap-3 sm:grid-cols-3">
						{MODES.map(({ mode, icon, title, description, ready }) => (
							<button
								key={mode}
								type="button"
								disabled={!ready}
								aria-pressed={purpose === "change" ? current === mode : undefined}
								onClick={() => choose(mode)}
								className={cn(
									"flex flex-col items-start gap-2 rounded-md border p-4 text-left transition-colors",
									"hover:bg-accent focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-transparent",
									current === mode && "border-primary bg-accent",
								)}
							>
								<HugeiconsIcon icon={icon} className="size-6" />
								<span className="font-medium">{t(title)}</span>
								<span className="text-muted-foreground text-xs leading-relaxed">{t(description)}</span>
								{ready && purpose === "new" && (
									<span className="text-muted-foreground mt-auto flex items-center gap-1.5 pt-1 text-xs"><FrameLabel frame={picked ?? usualFrame(mode)} /></span>
								)}
								{!ready && <span className="bg-muted rounded px-1.5 py-0.5 text-xs">{t("projectMode.comingSoon")}</span>}
							</button>
						))}
					</div>
					<div className="flex justify-end">
						<Button variant="text" className="text-muted-foreground" onClick={() => choose(null)}>
							{t(purpose === "new" ? "projectMode.skip" : "projectMode.none")}
						</Button>
					</div>
				</DialogBody>
			</DialogContent>
		</Dialog>
	);
}
