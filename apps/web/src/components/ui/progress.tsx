"use client";

import * as React from "react";
import { Progress as ProgressPrimitive } from "radix-ui";

import { cn } from "@/utils/ui";

const Progress = React.forwardRef<
	React.ElementRef<typeof ProgressPrimitive.Root>,
	React.ComponentPropsWithoutRef<typeof ProgressPrimitive.Root>
>(({ className, value, ...props }, ref) => (
	<ProgressPrimitive.Root
		ref={ref}
		// Without the value screen readers hear a bar that never moves.
		value={value}
		className={cn(
			"bg-accent relative h-2 w-full overflow-hidden rounded-full",
			className,
		)}
		{...props}
	>
		<ProgressPrimitive.Indicator
			// Glides between values instead of jumping.
			className="bg-primary size-full flex-1 transition-transform duration-300 ease-out motion-reduce:transition-none"
			style={{ transform: `translateX(-${100 - (value || 0)}%)` }}
		/>
	</ProgressPrimitive.Root>
));
Progress.displayName = ProgressPrimitive.Root.displayName;

export { Progress };
