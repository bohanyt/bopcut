import { cn } from "@/utils/ui";

/** Marks a text style that is in 3D. */
export function Solid3dBadge({ className }: { className?: string }) {
	return (
		<span data-3d-badge className={cn("shrink-0 rounded-sm border px-1 text-[10px] leading-4 font-semibold select-none", className)}>
			3D
		</span>
	);
}
