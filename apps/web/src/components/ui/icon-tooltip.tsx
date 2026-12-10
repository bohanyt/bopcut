"use client";

import * as React from "react";
import type { TActionWithOptionalArgs } from "@/actions";
import { useActionShortcut } from "@/actions/shortcut-label";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

/** The key set now for an action, after a control's name in its tooltip (nothing when it has no key). */
export function ShortcutHint({ action }: { action: TActionWithOptionalArgs }) {
	const shortcut = useActionShortcut(action);
	return shortcut ? <span className="text-muted-foreground ml-2">{shortcut}</span> : null;
}

/**
 * The tooltip of an icon-only control: its name and, when it runs an action, the key set for it. Props
 * and ref pass through to the control, so it can sit inside another trigger (a menu's or a sheet's). It
 * brings its own provider, so it works in any part of the page.
 */
export const IconTooltip = React.forwardRef<
	HTMLButtonElement,
	React.ComponentPropsWithoutRef<typeof TooltipTrigger> & {
		label: string;
		action?: TActionWithOptionalArgs;
		children: React.ReactElement;
	}
>(({ label, action, children, ...props }, ref) => (
	<TooltipProvider delayDuration={200}>
		<Tooltip>
			<TooltipTrigger asChild ref={ref} {...props}>
				{children}
			</TooltipTrigger>
			<TooltipContent>
				{label}
				{action ? <ShortcutHint action={action} /> : null}
			</TooltipContent>
		</Tooltip>
	</TooltipProvider>
));
IconTooltip.displayName = "IconTooltip";
