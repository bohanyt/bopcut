import { createContext, useContext } from "react";
import { cn } from "@/utils/ui";

/** True inside a rail place that holds several tabs: the switch above names the tab, so the header does not. */
export const InSharedPlace = createContext(false);

interface PanelViewProps extends React.HTMLAttributes<HTMLDivElement> {
	title?: string;
	actions?: React.ReactNode;
	children: React.ReactNode;
	headerClassName?: string;
	contentClassName?: string;
	scrollClassName?: string;
	hideHeader?: boolean;
	ref?: React.Ref<HTMLDivElement>;
	onScroll?: React.UIEventHandler<HTMLDivElement>;
	scrollRef?: React.Ref<HTMLDivElement>;
}

export function PanelView({
	title,
	actions,
	children,
	className,
	headerClassName,
	contentClassName,
	scrollClassName,
	hideHeader = false,
	ref,
	onScroll,
	scrollRef,
	...rest
}: PanelViewProps) {
	const shared = useContext(InSharedPlace);
	const shownTitle = shared ? undefined : title;
	const noHeader = hideHeader || (shared && !actions);
	return (
		<div
			className={cn("relative flex h-full flex-col", className)}
			ref={ref}
			{...rest}
		>
			{!noHeader && (
				<div data-panel-bar="" className={cn("@container bg-background h-11 shrink-0 pl-3 pr-2 flex items-center justify-between border-b", headerClassName)}>
					{shownTitle ? (
						<span className="text-muted-foreground text-sm">{shownTitle}</span>
					) : shared && <span />}
					{actions}
				</div>
			)}
			<div
				className={cn(
					"scrollbar-hidden size-full overflow-y-auto",
					noHeader ? "pt-4" : "pt-2",
					scrollClassName,
				)}
				ref={scrollRef}
				onScroll={onScroll}
			>
				<div className={cn("w-full flex-1 px-2 pt-0", contentClassName)}>
					{children}
				</div>
			</div>
		</div>
	);
}
