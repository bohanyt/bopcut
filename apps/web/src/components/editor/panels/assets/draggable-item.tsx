"use client";

import { useI18n } from "@/i18n/provider";
import { Check, Plus } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AspectRatio } from "@/components/ui/aspect-ratio";
import { Button } from "@/components/ui/button";
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "@/components/ui/tooltip";
import { useEditor } from "@/editor/use-editor";
import type { TimelineDragData } from "@/timeline/drag";
import { cn } from "@/utils/ui";
import type { MediaTime } from "@/wasm";
import { cardName } from "./card-name";

export interface DraggableItemProps {
	name: string;
	preview: ReactNode;
	dragData: TimelineDragData;
	onDragStart?: ({ e }: { e: React.DragEvent }) => void;
	/** Adds the item; `false` (or a promise of it) when nothing was added, so the + shows no check. */
	onAddToTimeline?: ({ currentTime }: { currentTime: MediaTime }) => void | boolean | Promise<void | boolean>;
	/** Names what the plus button does when it is not "Add to timeline". */
	addLabel?: string;
	aspectRatio?: number;
	className?: string;
	containerClassName?: string;
	shouldShowPlusOnDrag?: boolean;
	shouldShowLabel?: boolean;
	isRounded?: boolean;
	variant?: "card" | "compact";
	isDraggable?: boolean;
	/** A double click adds the item, as the + does; off where it opens the item instead. */
	addOnDoubleClick?: boolean;
}

export function DraggableItem({
	name,
	preview,
	dragData,
	onDragStart,
	onAddToTimeline,
	addLabel,
	aspectRatio = 16 / 9,
	className = "",
	containerClassName,
	shouldShowPlusOnDrag = true,
	shouldShowLabel = true,
	isRounded = true,
	variant = "card",
	isDraggable = true,
	addOnDoubleClick = true,
}: DraggableItemProps) {
	const { t } = useI18n();
	const [isDragging, setIsDragging] = useState(false);
	const [dragPosition, setDragPosition] = useState({ x: 0, y: 0 });
	const dragRef = useRef<HTMLDivElement>(null);
	const editor = useEditor();
	// The plus turns into a check for a moment after a tap adds the item: on a phone the sheet covers the timeline.
	const [added, setAdded] = useState(false);
	const addedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const shown = useRef(true);
	useEffect(() => {
		shown.current = true;
		return () => {
			shown.current = false;
			clearTimeout(addedTimer.current);
		};
	}, []);

	const handleAddToTimeline = async () => {
		// Only once it went in: an add that failed or was dropped (another project opened meanwhile) shows no check.
		if ((await onAddToTimeline?.({ currentTime: editor.playback.getCurrentTime() })) === false || !shown.current) return;
		setAdded(true);
		clearTimeout(addedTimer.current);
		addedTimer.current = setTimeout(() => setAdded(false), ADDED_MARK_MS);
	};

	// Not on the + itself: two quick clicks there already add two.
	const handleDoubleClick = addOnDoubleClick && onAddToTimeline
		? (event: React.MouseEvent) => {
			const button = (event.target as Element).closest("button");
			if (!button || button === event.currentTarget) void handleAddToTimeline();
		}
		: undefined;

	const emptyImg = new window.Image();
	emptyImg.src =
		"data:image/gif;base64,R0lGODlhAQABAIAAAAUEBAAAACwAAAAAAQABAAACAkQBADs=";

	useEffect(() => {
		if (!isDragging) return;

		const handleDragOver = (e: DragEvent) => {
			setDragPosition({ x: e.clientX, y: e.clientY });
		};

		document.addEventListener("dragover", handleDragOver);

		return () => {
			document.removeEventListener("dragover", handleDragOver);
		};
	}, [isDragging]);

	const handleDragStart = (event: React.DragEvent) => {
		event.dataTransfer.setDragImage(emptyImg, 0, 0);

		editor.timeline.dragSource.begin({
			dataTransfer: event.dataTransfer,
			dragData,
		});

		setDragPosition({ x: event.clientX, y: event.clientY });
		setIsDragging(true);

		onDragStart?.({ e: event });
	};

	const handleDragEnd = () => {
		setIsDragging(false);
		editor.timeline.dragSource.end();
	};

	return (
		<>
			{variant === "card" ? (
				<div
					ref={dragRef}
					className={cn("group relative", containerClassName ?? "w-28")}
				>
					<div
						className={cn(
							"relative flex h-auto w-full cursor-default flex-col gap-1 p-",
							className,
						)}
					>
						<AspectRatio
							ratio={aspectRatio}
							className={cn(
								"bg-accent relative overflow-hidden",
								isRounded && "rounded-sm",
								isDraggable && "[&::-webkit-drag-ghost]:opacity-0",
							)}
							draggable={isDraggable}
							onDragStart={isDraggable ? handleDragStart : undefined}
							onDragEnd={isDraggable ? handleDragEnd : undefined}
							onDoubleClick={handleDoubleClick}
						>
							{preview}
							{!isDragging && (
								<PlusButton
									className={cn("group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100", added ? "opacity-100" : "opacity-0")}
									onClick={() => void handleAddToTimeline()}
									label={addLabel}
									added={added}
								/>
							)}
						</AspectRatio>
						{shouldShowLabel && (
							<span
								className="text-muted-foreground w-full truncate text-left text-[0.7rem]"
								title={name}
							>
								<span className="sr-only">{name}</span>
								<span aria-hidden="true">{cardName(name)}</span>
							</span>
						)}
					</div>
				</div>
			) : (
				<div
					ref={dragRef}
					className={cn("group relative w-full", containerClassName)}
				>
					<button
						type="button"
						className={cn(
							"flex h-8 w-full cursor-default items-center gap-3 px-1 outline-none",
							isDraggable && "[&::-webkit-drag-ghost]:opacity-0",
							className,
						)}
						draggable={isDraggable}
						onDragStart={isDraggable ? handleDragStart : undefined}
						onDragEnd={isDraggable ? handleDragEnd : undefined}
						onDoubleClick={handleDoubleClick}
					>
						<div className="size-6 shrink-0 overflow-hidden rounded-sm">
							{preview}
						</div>
						<span className="w-full flex-1 truncate text-sm text-left">
							{name}
						</span>
					</button>
				</div>
			)}

			{isDraggable &&
				isDragging &&
				typeof document !== "undefined" &&
				createPortal(
					<div
						className="pointer-events-none fixed z-9999"
						style={{
							left: dragPosition.x - 40,
							top: dragPosition.y - 40,
						}}
					>
						<div className="w-[80px]">
							<AspectRatio
								ratio={1}
								className="ring-primary relative overflow-hidden rounded-md shadow-2xl ring-3"
							>
								<div className="size-full [&_img]:size-full [&_img]:rounded-none [&_img]:object-cover">
									{preview}
								</div>
								{shouldShowPlusOnDrag && (
									<PlusButton
										onClick={() => void handleAddToTimeline()}
										label={addLabel}
										tooltipText={addLabel ?? t("assets.addByDrag")}
									/>
								)}
							</AspectRatio>
						</div>
					</div>,
					document.body,
				)}
		</>
	);
}

/** How long the plus shows a check after it added its item. */
const ADDED_MARK_MS = 600;

function PlusButton({
	className,
	onClick,
	label,
	tooltipText,
	added = false,
}: {
	className?: string;
	onClick?: () => void;
	label?: string;
	tooltipText?: string;
	added?: boolean;
}) {
	const { t } = useI18n();
	const button = (
		<Button
			size="icon"
			className={cn(
				"bg-background hover:bg-background text-foreground absolute right-2 bottom-2 size-5",
				className,
			)}
			onClick={(e) => {
				e.preventDefault();
				e.stopPropagation();
				onClick?.();
			}}
			// Says it was added while the check shows.
			aria-label={added ? t("assets.added") : (label ?? t("sounds.addToTimeline"))}
			title={tooltipText}
			data-added={added || undefined}
		>
			{added ? <Check /> : <Plus />}
		</Button>
	);

	if (tooltipText) {
		return (
			<Tooltip>
				<TooltipTrigger asChild>{button}</TooltipTrigger>
				<TooltipContent>
					<p>{tooltipText}</p>
				</TooltipContent>
			</Tooltip>
		);
	}

	return button;
}
