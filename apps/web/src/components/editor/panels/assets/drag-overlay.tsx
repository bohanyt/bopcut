import { useI18n } from "@/i18n/provider";
import { HugeiconsIcon } from "@hugeicons/react";
import { Link01Icon, UploadIcon } from "@hugeicons/core-free-icons";
import { Button } from "@/components/ui/button";
import { cn } from "@/utils/ui";

interface MediaDragOverlayProps {
	isVisible: boolean;
	isProcessing?: boolean;
	progress?: number;
	onClick?: () => void;
	/** Also offers to bring media in from a link (an empty bin: recordings or links come first). */
	onFromUrl?: () => void;
}

export function MediaDragOverlay({
	isVisible,
	isProcessing = false,
	progress = 0,
	onClick,
	onFromUrl,
}: MediaDragOverlayProps) {
	const { t } = useI18n();
	if (!isVisible) return null;

	const handleClick = ({
		event,
	}: {
		event: React.MouseEvent<HTMLButtonElement>;
	}) => {
		if (isProcessing || !onClick) return;
		event.preventDefault();
		event.stopPropagation();
		onClick();
	};

	const className = "bg-foreground/5 flex flex-col items-center justify-center gap-4 rounded-lg p-8 text-center";
	const icon = (
		<div className="flex items-center justify-center">
			<HugeiconsIcon icon={UploadIcon} className="text-foreground size-10" />
		</div>
	);

	// While files import there is nothing to click: a plain box, so the progress bar is not hidden inside a button.
	if (isProcessing) {
		return (
			<div className={className}>
				{icon}
				<ImportProgress progress={progress} className="max-w-xs" />
			</div>
		);
	}

	const drop = (
		<button
			className={cn(className, "hover:bg-foreground/10", onFromUrl && "w-full")}
			type="button"
			disabled={!onClick}
			onClick={(event) => handleClick({ event })}
		>
			{icon}
			<div className="space-y-2">
				<p className="text-muted-foreground max-w-sm text-xs">{t("assets.dragFiles")}</p>
			</div>
		</button>
	);
	if (!onFromUrl) return drop;
	return (
		<div className="flex flex-col items-center gap-3">
			{drop}
			<Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={onFromUrl}>
				<HugeiconsIcon icon={Link01Icon} className="size-4" />
				{t("assets.addFromLink")}
			</Button>
		</div>
	);
}

/** How far an import is: the percent, a named progress bar, and one announcement that it runs. */
export function ImportProgress({ progress, className }: { progress: number; className?: string }) {
	const { t } = useI18n();
	const percent = Math.round(progress);
	return (
		<div className={cn("flex w-full flex-col gap-2", className)}>
			<span className="sr-only" role="status">{t("assets.importingFiles")}</span>
			<p className="text-muted-foreground text-xs" aria-hidden>{t("assets.processingFiles", { progress: percent })}</p>
			<div
				role="progressbar"
				aria-label={t("assets.importingFiles")}
				aria-valuemin={0}
				aria-valuemax={100}
				aria-valuenow={percent}
				className="bg-muted/50 h-2 w-full rounded-full"
			>
				<div className="bg-primary h-2 rounded-full" style={{ width: `${percent}%` }} />
			</div>
		</div>
	);
}
