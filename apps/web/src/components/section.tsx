import { useI18n } from "@/i18n/provider";
import { createContext, useContext, useEffect, useId, useState } from "react";
import { cn } from "@/utils/ui";
import { HugeiconsIcon } from "@hugeicons/react";
import { ArrowDownIcon } from "@hugeicons/core-free-icons";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";

const sectionExpandedCache = new Map<string, boolean>();
const mountedSectionKeys = new Set<string>();

interface SectionContext {
	isOpen: boolean;
	toggle: () => void;
	collapsible: boolean;
	/** The content's id, which the header toggle controls. */
	contentId?: string;
	/** Opens it, and those it is in; true when one was folded. */
	reveal: () => boolean;
}

const SectionCtx = createContext<SectionContext | null>(null);

function useSectionContext() {
	return useContext(SectionCtx);
}

/** How long a section takes to open. */
export const SECTION_OPENS_MS = 100;
/** Opens the sections something is in, for one that is asked for from elsewhere; true when one was folded. */
export function useRevealSection(): () => boolean {
	const section = useSectionContext();
	return () => section?.reveal() ?? false;
}

interface SectionProps {
	children: React.ReactNode;
	collapsible?: boolean;
	defaultOpen?: boolean;
	/** Opens it when it mounts even if it was folded last time (a part just added). */
	forceOpen?: boolean;
	/** Whether it is open, where its owner decides: then the header only asks `onOpenChange`. */
	open?: boolean;
	onOpenChange?: (open: boolean) => void;
	sectionKey?: string;
	className?: string;
	showTopBorder?: boolean;
	showBottomBorder?: boolean;
}

export function Section({
	children,
	collapsible = false,
	defaultOpen = true,
	forceOpen = false,
	open,
	onOpenChange,
	sectionKey,
	className,
	showTopBorder = false,
	showBottomBorder = true,
}: SectionProps) {
	const cached = sectionKey ? sectionExpandedCache.get(sectionKey) : undefined;
	const [ownOpen, setIsOpen] = useState(() => {
		if (!forceOpen) return cached ?? defaultOpen;
		if (sectionKey) sectionExpandedCache.set(sectionKey, true);
		return true;
	});
	const isOpen = open ?? ownOpen;
	const contentId = useId();
	const around = useSectionContext();

	useEffect(() => {
		if (!sectionKey) return;
		if (
			process.env.NODE_ENV !== "production" &&
			mountedSectionKeys.has(sectionKey)
		) {
			console.error(
				`[Section] duplicate sectionKey mounted simultaneously: "${sectionKey}"`,
			);
		}
		mountedSectionKeys.add(sectionKey);
		return () => {
			mountedSectionKeys.delete(sectionKey);
		};
	}, [sectionKey]);

	const toggle = () => {
		const next = !isOpen;
		onOpenChange?.(next);
		if (open !== undefined) return;
		setIsOpen(next);
		if (sectionKey) sectionExpandedCache.set(sectionKey, next);
	};
	const reveal = () => {
		const outside = around?.reveal() ?? false;
		if (!collapsible || isOpen) return outside;
		toggle();
		return true;
	};

	return (
		<SectionCtx.Provider value={{ isOpen, toggle, collapsible, contentId, reveal }}>
			<div
				className={cn(
					"flex flex-col",
					showTopBorder && "border-t first:border-t-0",
					showBottomBorder && "border-b",
					className,
				)}
			>
				{children}
			</div>
		</SectionCtx.Provider>
	);
}

interface SectionHeaderProps {
	children?: React.ReactNode;
	trailing?: React.ReactNode;
	leading?: React.ReactNode;
	actions?: React.ReactNode;
	onClick?: () => void;
	className?: string;
}

export function SectionHeader({
	children,
	trailing,
	leading,
	actions,
	onClick,
	className,
}: SectionHeaderProps) {
	const { t } = useI18n();
	const ctx = useSectionContext();
	const isCollapsible = ctx?.collapsible ?? false;
	const isOpen = ctx?.isOpen ?? true;
	const isInteractive = isCollapsible || !!onClick;
	const handleClick = isCollapsible ? ctx?.toggle : onClick;

	const chevronIcon = (
		<HugeiconsIcon
			icon={ArrowDownIcon}
			className={cn(
				"size-4 shrink-0 transition-transform duration-200 ease-out",
				isOpen
					? "rotate-0 text-foreground"
					: "-rotate-90 text-muted-foreground",
			)}
		/>
	);

	const trailingArea =
		trailing || isCollapsible ? (
			<div className="flex items-center">
				{trailing}
				{isCollapsible && (
					// The header itself is the toggle for keyboards and screen readers; the chevron is for the pointer.
					<Button
						variant="ghost"
						size="icon"
						tabIndex={-1}
						aria-hidden
						aria-label={t(isOpen ? "common.collapseSection" : "common.expandSection")}
						onClick={handleClick}
					>
						{chevronIcon}
					</Button>
				)}
			</div>
		) : null;

	const innerContent = isInteractive ? (
		<button
			type="button"
			className="min-w-0 flex-1 flex items-center gap-2 h-full cursor-pointer text-left"
			aria-expanded={isCollapsible ? isOpen : undefined}
			aria-controls={isCollapsible ? ctx?.contentId : undefined}
			onClick={handleClick}
		>
			{leading}
			<div className="min-w-0 flex-1 flex items-center">{children}</div>
		</button>
	) : (
		<>
			{leading}
			<div className="min-w-0 flex-1 flex items-center">{children}</div>
		</>
	);

	return (
		<div
			data-section-header=""
			className={cn("flex h-11 w-full items-center gap-2 px-3.5", className)}
		>
			{innerContent}
			{trailingArea}
			{actions}
		</div>
	);
}

export function SectionTitle({
	children,
	className,
	onClick,
}: {
	children: React.ReactNode;
	className?: string;
	onClick?: () => void;
}) {
	const ctx = useSectionContext();
	const isCollapsible = ctx?.collapsible ?? false;
	const isOpen = ctx?.isOpen ?? true;

	const titleClass = cn(
		"text-sm font-medium",
		isCollapsible && isOpen ? "text-foreground" : "text-muted-foreground",
		className,
	);

	if (onClick) {
		return (
			<button
				type="button"
				className={cn("cursor-pointer", titleClass)}
				onClick={onClick}
			>
				{children}
			</button>
		);
	}

	return <span className={titleClass}>{children}</span>;
}

export function SectionFields({
	children,
	className,
}: {
	children: React.ReactNode;
	className?: string;
}) {
	return (
		<div className={cn("flex flex-col gap-3.5", className)}>{children}</div>
	);
}

/** Two fields side by side; the panel one of them opens goes under both, as wide as the two. */
export function FieldPair({ children }: { children: React.ReactNode }) {
	return <div data-field-pair="" className="grid grid-cols-2 gap-2 [&>[data-rules-panel]]:order-1 [&>[data-rules-panel]]:col-span-2">{children}</div>;
}

export function SectionField({
	label,
	beforeLabel,
	afterLabel,
	children,
	className,
}: {
	label: string;
	beforeLabel?: React.ReactNode;
	/** A small control at the right end of the label's line (a switch that changes the field). */
	afterLabel?: React.ReactNode;
	children: React.ReactNode;
	className?: string;
}) {
	return (
		<div data-field="" className={cn("flex flex-col gap-2", className)}>
			<div className="flex min-h-4 items-center gap-1.5">
				{/* On touch, far enough apart that the areas around two buttons do not meet. */}
				{beforeLabel && <div className="flex items-center gap-1.5 pointer-coarse:gap-5.5">{beforeLabel}</div>}
				<Label>{label}</Label>
				{afterLabel && <div data-field-after="" className="ml-auto flex items-center gap-1.5">{afterLabel}</div>}
			</div>
			{children}
		</div>
	);
}

export function SectionContent({
	children,
	className,
}: {
	children: React.ReactNode;
	className?: string;
}) {
	const ctx = useSectionContext();
	const isCollapsible = ctx?.collapsible ?? false;
	const isOpen = ctx?.isOpen ?? true;

	const content = <div className={cn("p-4 pt-0", className)}>{children}</div>;

	if (isCollapsible) {
		return (
			<div
				id={ctx?.contentId}
				// Closed, its fields are out of the tab order and hidden from screen readers too.
				inert={!isOpen}
				className={cn(
					"grid transition-[grid-template-rows] duration-100 ease-out",
					isOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
				)}
			>
				<div className="overflow-hidden">{content}</div>
			</div>
		);
	}

	return content;
}
