"use client";

import * as React from "react";
import { ContextMenu as ContextMenuPrimitive } from "radix-ui";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/utils/ui";
import { HugeiconsIcon } from "@hugeicons/react";
import {
	Tick02Icon,
	ArrowRightIcon,
	CircleIcon,
} from "@hugeicons/core-free-icons";
import { useOverlayOpenChange } from "./use-overlay-open-change";
import { usePortalContainer } from "./portal-container";
import { MENU_MOTION } from "./overlay-motion";
import { useIsMobile } from "@/hooks/use-mobile";

function ContextMenu({
	onOpenChange,
	...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Root>) {
	const handleOpenChange = useOverlayOpenChange({
		onOpenChange,
	});
	return (
		<ContextMenuPrimitive.Root onOpenChange={handleOpenChange} {...props} />
	);
}

const ContextMenuTrigger = ContextMenuPrimitive.Trigger;

const ContextMenuGroup = ContextMenuPrimitive.Group;

const ContextMenuPortal = ContextMenuPrimitive.Portal;

// On a phone no submenu fits beside its menu: it opens in place, below its row, one at a time.
type InPlace = { open: string | null; setOpen: (id: string | null) => void };
const InPlaceContext = React.createContext<InPlace | null>(null);
const InPlaceSubContext = React.createContext<{ id: string; isOpen: boolean; setOpen: (open: boolean) => void } | null>(null);

function InPlaceSubs({ children }: { children?: React.ReactNode }) {
	const isPhone = useIsMobile();
	const [open, setOpen] = React.useState<string | null>(null);
	const value = React.useMemo(() => (isPhone ? { open, setOpen } : null), [isPhone, open]);
	return <InPlaceContext.Provider value={value}>{children}</InPlaceContext.Provider>;
}

function ContextMenuSub({ children, ...props }: React.ComponentProps<typeof ContextMenuPrimitive.Sub>) {
	const menu = React.useContext(InPlaceContext);
	const id = React.useId();
	if (!menu) return <ContextMenuPrimitive.Sub {...props}>{children}</ContextMenuPrimitive.Sub>;
	const setOpen = (open: boolean) => menu.setOpen(open ? id : null);
	return <InPlaceSubContext.Provider value={{ id, isOpen: menu.open === id, setOpen }}>{children}</InPlaceSubContext.Provider>;
}

/** An open submenu on a phone: its items under its row, scrolled into view. Left in it goes back to the row. */
function InPlaceSubContent({ id, onClose, children, ...props }: { id: string; onClose: () => void; children?: React.ReactNode; onClick?: React.MouseEventHandler<HTMLDivElement> }) {
	const ref = React.useRef<HTMLDivElement>(null);
	React.useEffect(() => {
		// In a block: Chrome answers with a promise, which React would take for a clean-up.
		void ref.current?.scrollIntoView({ block: "nearest" });
	}, []);
	return (
		<ContextMenuPrimitive.Group
			ref={ref}
			id={id}
			aria-labelledby={`${id}-row`}
			className="ml-4 border-l pl-1"
			onKeyDown={(event) => {
				if (event.key !== "ArrowLeft") return;
				document.getElementById(`${id}-row`)?.focus();
				onClose();
			}}
			{...props}
		>
			{children}
		</ContextMenuPrimitive.Group>
	);
}

const ContextMenuRadioGroup = ContextMenuPrimitive.RadioGroup;

const contextMenuItemVariants = cva(
	"relative flex cursor-pointer select-none items-center gap-2 rounded-sm px-3 py-1.5 pointer-coarse:min-h-11 text-sm text-foreground/85 outline-hidden data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:size-3.5 [&_svg]:shrink-0",
	{
		variants: {
			variant: {
				default:
					"focus:bg-accent focus:text-accent-foreground [&_svg]:text-muted-foreground",
				destructive:
					"text-destructive focus:bg-destructive/10 focus:text-destructive [&_svg]:text-destructive",
			},
		},
		defaultVariants: {
			variant: "default",
		},
	},
);

const ContextMenuSubTrigger = React.forwardRef<
	React.ElementRef<typeof ContextMenuPrimitive.SubTrigger>,
	React.ComponentPropsWithoutRef<typeof ContextMenuPrimitive.SubTrigger> & {
		inset?: boolean;
		variant?: VariantProps<typeof contextMenuItemVariants>["variant"];
		icon?: React.ReactNode;
	}
>(
	(
		{ className, inset, children, variant = "default", icon, ...props },
		ref,
	) => {
		const inPlace = React.useContext(InPlaceSubContext);
		const look = cn(contextMenuItemVariants({ variant }), (inset || Boolean(icon)) && "pl-8", className);
		const content = (
			<>
				{icon && <ContextMenuItemIcon>{icon}</ContextMenuItemIcon>}
				{children}
				<HugeiconsIcon
					icon={ArrowRightIcon}
					className={cn("ml-auto text-muted-foreground/80", inPlace?.isOpen && "rotate-90")}
				/>
			</>
		);
		if (!inPlace) {
			return (
				<ContextMenuPrimitive.SubTrigger ref={ref} className={cn("data-[state=open]:bg-accent data-[state=open]:text-accent-foreground", look)} {...props}>
					{content}
				</ContextMenuPrimitive.SubTrigger>
			);
		}
		return (
			<ContextMenuPrimitive.Item
				ref={ref}
				id={`${inPlace.id}-row`}
				className={look}
				aria-expanded={inPlace.isOpen}
				aria-controls={inPlace.isOpen ? inPlace.id : undefined}
				{...props}
				onSelect={(event) => {
					event.preventDefault();
					inPlace.setOpen(!inPlace.isOpen);
				}}
				onKeyDown={(event) => {
					if (event.key === "ArrowRight") inPlace.setOpen(true);
					else if (event.key === "ArrowLeft") inPlace.setOpen(false);
				}}
			>
				{content}
			</ContextMenuPrimitive.Item>
		);
	},
);
ContextMenuSubTrigger.displayName = ContextMenuPrimitive.SubTrigger.displayName;

/** An item's icon, in the same place on an item and on the row of a submenu. */
const ContextMenuItemIcon = ({ children }: { children: React.ReactNode }) => (
	<span className="absolute left-3 flex size-3.5 items-center justify-center text-muted-foreground [&_svg]:size-3.5 [&_svg]:shrink-0">
		{children}
	</span>
);

/** A menu longer than the screen is scrolled: its last items could not be reached. */
const SCROLLED = "max-h-(--radix-context-menu-content-available-height) overflow-x-hidden overflow-y-auto overscroll-contain";

// A phone has room for a whole menu on neither side of a finger: the menu takes the room there is.
const WITHIN_SCREEN = "max-sm:min-w-[min(12rem,var(--radix-context-menu-content-available-width))] max-sm:max-w-(--radix-context-menu-content-available-width)";

const ContextMenuSubContent = React.forwardRef<
	React.ElementRef<typeof ContextMenuPrimitive.SubContent>,
	React.ComponentPropsWithoutRef<typeof ContextMenuPrimitive.SubContent>
>(({ className, ...props }, ref) => {
	const inPlace = React.useContext(InPlaceSubContext);
	if (inPlace) {
		return inPlace.isOpen ? <InPlaceSubContent id={inPlace.id} onClose={() => inPlace.setOpen(false)} onClick={props.onClick}>{props.children}</InPlaceSubContent> : null;
	}
	return (
		<ContextMenuPrimitive.SubContent
			ref={ref}
			collisionPadding={8}
			className={cn(
				"bg-popover text-popover-foreground z-300 min-w-48 rounded-md border shadow-xl p-1",
				SCROLLED,
				WITHIN_SCREEN,
				MENU_MOTION,
				className,
			)}
			{...props}
		/>
	);
});
ContextMenuSubContent.displayName = ContextMenuPrimitive.SubContent.displayName;

const ContextMenuContent = React.forwardRef<
	React.ElementRef<typeof ContextMenuPrimitive.Content>,
	React.ComponentPropsWithoutRef<typeof ContextMenuPrimitive.Content> & {
		container?: HTMLElement | null;
	}
>(({ className, container, children, ...props }, ref) => {
	const fullscreen = usePortalContainer();
	return (
		<ContextMenuPrimitive.Portal container={container ?? fullscreen}>
			<ContextMenuPrimitive.Content
				ref={ref}
				collisionPadding={8}
				className={cn(
					"bg-popover text-popover-foreground z-300 min-w-48 rounded-md border shadow-xl p-1",
					SCROLLED,
					WITHIN_SCREEN,
					MENU_MOTION,
					className,
				)}
				{...props}
			>
				<InPlaceSubs>{children}</InPlaceSubs>
			</ContextMenuPrimitive.Content>
		</ContextMenuPrimitive.Portal>
	);
});
ContextMenuContent.displayName = ContextMenuPrimitive.Content.displayName;

const ContextMenuItem = React.forwardRef<
	React.ElementRef<typeof ContextMenuPrimitive.Item>,
	React.ComponentPropsWithoutRef<typeof ContextMenuPrimitive.Item> & {
		inset?: boolean;
		variant?: VariantProps<typeof contextMenuItemVariants>["variant"];
		icon?: React.ReactNode;
		textRight?: string;
	}
>(
	(
		{
			className,
			inset,
			variant = "default",
			icon,
			children,
			textRight,
			...props
		},
		ref,
	) => {
		const shouldInsetContent = inset || Boolean(icon);

		return (
			<ContextMenuPrimitive.Item
				ref={ref}
				className={cn(
					contextMenuItemVariants({ variant }),
					shouldInsetContent && "pl-8",
					className,
				)}
				{...props}
			>
				{icon && <ContextMenuItemIcon>{icon}</ContextMenuItemIcon>}
				{children}
				{textRight && (
					<span className="ml-auto text-[0.60rem] tracking-widest text-muted-foreground/80 mb-0.5 pointer-coarse:hidden">
						{textRight}
					</span>
				)}
			</ContextMenuPrimitive.Item>
		);
	},
);
ContextMenuItem.displayName = ContextMenuPrimitive.Item.displayName;

const ContextMenuCheckboxItem = React.forwardRef<
	React.ElementRef<typeof ContextMenuPrimitive.CheckboxItem>,
	React.ComponentPropsWithoutRef<typeof ContextMenuPrimitive.CheckboxItem> & {
		variant?: VariantProps<typeof contextMenuItemVariants>["variant"];
		icon?: React.ReactNode;
	}
>(
	(
		{ className, children, checked, variant = "default", icon, ...props },
		ref,
	) => (
		<ContextMenuPrimitive.CheckboxItem
			ref={ref}
			className={cn(
				contextMenuItemVariants({ variant }),
				"pr-2 pl-8",
				className,
			)}
			checked={checked}
			{...props}
		>
			<span className="absolute left-3 flex size-3.5 items-center justify-center">
				<ContextMenuPrimitive.ItemIndicator>
					<HugeiconsIcon icon={Tick02Icon} className="size-4" />
				</ContextMenuPrimitive.ItemIndicator>
			</span>
			{icon && (
				<span className="size-4 shrink-0 text-muted-foreground">{icon}</span>
			)}
			{children}
		</ContextMenuPrimitive.CheckboxItem>
	),
);
ContextMenuCheckboxItem.displayName =
	ContextMenuPrimitive.CheckboxItem.displayName;

const ContextMenuRadioItem = React.forwardRef<
	React.ElementRef<typeof ContextMenuPrimitive.RadioItem>,
	React.ComponentPropsWithoutRef<typeof ContextMenuPrimitive.RadioItem> & {
		variant?: VariantProps<typeof contextMenuItemVariants>["variant"];
		icon?: React.ReactNode;
	}
>(({ className, children, variant = "default", icon, ...props }, ref) => (
	<ContextMenuPrimitive.RadioItem
		ref={ref}
		className={cn(contextMenuItemVariants({ variant }), "pr-2 pl-8", className)}
		{...props}
	>
		<span className="absolute left-2 flex size-3.5 items-center justify-center">
			<ContextMenuPrimitive.ItemIndicator>
				<HugeiconsIcon icon={CircleIcon} className="size-2 fill-current" />
			</ContextMenuPrimitive.ItemIndicator>
		</span>
		{icon && (
			<span className="size-4 shrink-0 text-muted-foreground">{icon}</span>
		)}
		{children}
	</ContextMenuPrimitive.RadioItem>
));
ContextMenuRadioItem.displayName = ContextMenuPrimitive.RadioItem.displayName;

const ContextMenuLabel = React.forwardRef<
	React.ElementRef<typeof ContextMenuPrimitive.Label>,
	React.ComponentPropsWithoutRef<typeof ContextMenuPrimitive.Label> & {
		inset?: boolean;
		icon?: React.ReactNode;
	}
>(({ className, inset, icon, children, ...props }, ref) => (
	<ContextMenuPrimitive.Label
		ref={ref}
		className={cn(
			"flex items-center gap-2 px-3 py-1.5 text-sm font-semibold text-foreground",
			inset && "pl-8",
			className,
		)}
		{...props}
	>
		{icon && (
			<span className="size-4 shrink-0 text-muted-foreground">{icon}</span>
		)}
		{children}
	</ContextMenuPrimitive.Label>
));
ContextMenuLabel.displayName = ContextMenuPrimitive.Label.displayName;

/** A few choices of one kind, under their name, which is read with each ("Reduce noise, Light"). */
function ContextMenuChoices({ label, icon, children, ...props }: { label: string; icon?: React.ReactNode } & React.ComponentPropsWithoutRef<typeof ContextMenuPrimitive.Group>) {
	const id = React.useId();
	return (
		<ContextMenuPrimitive.Group aria-labelledby={id} {...props}>
			<ContextMenuPrimitive.Label id={id} className="relative flex items-center px-3 pt-2 pb-1 pl-8 text-xs text-muted-foreground">
				{icon && <ContextMenuItemIcon>{icon}</ContextMenuItemIcon>}
				{label}
			</ContextMenuPrimitive.Label>
			{children}
		</ContextMenuPrimitive.Group>
	);
}

const ContextMenuSeparator = React.forwardRef<
	React.ElementRef<typeof ContextMenuPrimitive.Separator>,
	React.ComponentPropsWithoutRef<typeof ContextMenuPrimitive.Separator>
>(({ className, ...props }, ref) => (
	<ContextMenuPrimitive.Separator
		ref={ref}
		className={cn("bg-border mx-1 my-1.5 h-px", className)}
		{...props}
	/>
));
ContextMenuSeparator.displayName = ContextMenuPrimitive.Separator.displayName;

const ContextMenuShortcut = ({
	className,
	...props
}: React.HTMLAttributes<HTMLSpanElement>) => {
	return (
		<span
			className={cn(
				"ml-auto text-xs tracking-widest text-muted-foreground opacity-60 pointer-coarse:hidden",
				className,
			)}
			{...props}
		/>
	);
};
ContextMenuShortcut.displayName = "ContextMenuShortcut";

export {
	ContextMenu,
	ContextMenuTrigger,
	ContextMenuContent,
	ContextMenuItem,
	ContextMenuCheckboxItem,
	ContextMenuRadioItem,
	ContextMenuLabel,
	ContextMenuChoices,
	ContextMenuSeparator,
	ContextMenuShortcut,
	ContextMenuGroup,
	ContextMenuPortal,
	ContextMenuSub,
	ContextMenuSubContent,
	ContextMenuSubTrigger,
	ContextMenuRadioGroup,
};
