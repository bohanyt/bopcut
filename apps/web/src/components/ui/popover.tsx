"use client";

import * as React from "react";
import { Popover as PopoverPrimitive } from "radix-ui";
import { cn } from "@/utils/ui";
import { useOverlayOpenChange } from "./use-overlay-open-change";
import { watchTouchDismiss } from "./touch-dismiss";
import { usePortalContainer } from "./portal-container";
import { MENU_MOTION } from "./overlay-motion";

/** Closes the popover the content is in; null outside this file's `Popover`. */
const PopoverCloseContext = React.createContext<(() => void) | null>(null);

function Popover({
	open,
	onOpenChange,
	defaultOpen,
	...props
}: React.ComponentProps<typeof PopoverPrimitive.Root>) {
	const handleOpenChange = useOverlayOpenChange({
		open,
		onOpenChange,
	});
	// Held here when the owner does not hold it, so the content can close its own popover.
	const [ownOpen, setOwnOpen] = React.useState(defaultOpen ?? false);
	const change = React.useCallback((next: boolean) => {
		setOwnOpen(next);
		handleOpenChange(next);
	}, [handleOpenChange]);
	const close = React.useCallback(() => change(false), [change]);
	return (
		<PopoverCloseContext.Provider value={close}>
			<PopoverPrimitive.Root
				open={open ?? ownOpen}
				onOpenChange={change}
				{...props}
			/>
		</PopoverCloseContext.Provider>
	);
}

const PopoverTrigger = PopoverPrimitive.Trigger;

const PopoverAnchor = PopoverPrimitive.Anchor;

const PopoverClose = PopoverPrimitive.Close;

const PopoverContent = React.forwardRef<
	React.ElementRef<typeof PopoverPrimitive.Content>,
	React.ComponentPropsWithoutRef<typeof PopoverPrimitive.Content>
>(({ className, align = "center", sideOffset = 4, onPointerDownCapture, onCloseAutoFocus, ...props }, ref) => {
	const [content, setContent] = React.useState<HTMLDivElement | null>(null);
	// The last press anywhere in the popover, also in what it opened elsewhere on the page.
	const pressedInside = React.useRef<Event | null>(null);
	// Set when a touch outside closed it: the focus then stays where it is, as after any press outside.
	const closedByTouch = React.useRef(false);
	const close = React.useContext(PopoverCloseContext);
	const { onPointerDownOutside, onInteractOutside } = props;
	const outside = React.useRef({ onPointerDownOutside, onInteractOutside, close });
	React.useEffect(() => {
		outside.current = { onPointerDownOutside, onInteractOutside, close };
	}, [onPointerDownOutside, onInteractOutside, close]);
	const canClose = close !== null;
	// On touch, a tap outside only closes the popover (see touch-dismiss.ts). Watched while it is shown.
	React.useEffect(() => {
		if (!content || !canClose) return;
		closedByTouch.current = false;
		return watchTouchDismiss({
			doc: content.ownerDocument,
			// While it animates away it is closed already.
			content: () => (content.dataset.state === "closed" ? null : content),
			startedInside: (press) => pressedInside.current === press,
			// The owner's own rule for presses outside, asked as the popover asks it. These handlers only decide.
			keepsOpen: ({ target, event: press }) => {
				const event = new CustomEvent<{ originalEvent: PointerEvent }>("dismissableLayer.pointerDownOutside", { cancelable: true, detail: { originalEvent: press } });
				// Sent to what was pressed, so the handlers read `event.target` as they do for the popover.
				const ask = () => {
					outside.current.onPointerDownOutside?.(event);
					outside.current.onInteractOutside?.(event);
				};
				target.addEventListener(event.type, ask, { once: true });
				target.dispatchEvent(event);
				target.removeEventListener(event.type, ask);
				return event.defaultPrevented;
			},
			close: () => {
				closedByTouch.current = true;
				outside.current.close?.();
			},
		});
	}, [content, canClose]);
	const setRefs = React.useCallback((node: HTMLDivElement | null) => {
		setContent(node);
		if (typeof ref === "function") ref(node);
		else if (ref) ref.current = node;
	}, [ref]);
	return (
		<PopoverPrimitive.Portal container={usePortalContainer()}>
			<PopoverPrimitive.Content
				ref={setRefs}
				align={align}
				sideOffset={sideOffset}
				className={cn(
					"bg-popover text-popover-foreground z-300 w-72 rounded-md border p-4 shadow-[0_0_10px_rgba(0,0,0,0.15)] outline-hidden",
					MENU_MOTION,
					className,
				)}
				onPointerDownCapture={(event) => {
					pressedInside.current = event.nativeEvent;
					onPointerDownCapture?.(event);
				}}
				onCloseAutoFocus={(event) => {
					onCloseAutoFocus?.(event);
					if (closedByTouch.current) event.preventDefault();
					closedByTouch.current = false;
				}}
				{...props}
			/>
		</PopoverPrimitive.Portal>
	);
});
PopoverContent.displayName = PopoverPrimitive.Content.displayName;

export { Popover, PopoverTrigger, PopoverContent, PopoverAnchor, PopoverClose };
