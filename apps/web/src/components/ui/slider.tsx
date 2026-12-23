"use client";

import * as React from "react";
import { Slider as SliderPrimitive } from "radix-ui";

import { cn } from "@/utils/ui";

const Slider = React.forwardRef<
	React.ElementRef<typeof SliderPrimitive.Root>,
	React.ComponentPropsWithoutRef<typeof SliderPrimitive.Root> & {
		className?: string;
		/** What the thumb's position means, for screen readers, when it is not the value itself. */
		valueText?: string;
	}
>(({ className, valueText, "aria-label": label, "aria-labelledby": labelledBy, ...props }, ref) => (
	<SliderPrimitive.Root
		ref={ref}
		data-slider=""
		className={cn(
			"relative flex w-full touch-none items-center select-none",
			className,
		)}
		{...props}
	>
		<SliderPrimitive.Track className="bg-accent relative h-1.5 w-full grow overflow-hidden rounded-full">
			<SliderPrimitive.Range className="bg-primary absolute h-full" />
		</SliderPrimitive.Track>
		{/* The thumb is what has role="slider" and takes focus, so the name goes on it, not on the root. */}
		<SliderPrimitive.Thumb aria-label={label} aria-labelledby={labelledBy} aria-valuetext={valueText} className="border-primary/50 bg-background focus-visible:ring-ring block size-4 rounded-full border shadow-sm focus-visible:ring-1 focus-visible:outline-hidden disabled:pointer-events-none disabled:opacity-50" />
	</SliderPrimitive.Root>
));
Slider.displayName = SliderPrimitive.Root.displayName;

export { Slider };
