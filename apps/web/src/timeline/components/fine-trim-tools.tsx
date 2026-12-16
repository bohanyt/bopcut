"use client";

// Choosing Roll, Slip or Slide: the toolbar's menu, the clip menu's submenu, and the mark beside the ruler
// that says which tool is on and turns it off.
import { HugeiconsIcon } from "@hugeicons/react";
import { Cancel01Icon, Cursor01Icon } from "@hugeicons/core-free-icons";
import { invokeAction } from "@/actions";
import { useActionShortcut } from "@/actions/shortcut-label";
import { ContextMenuItem, ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger } from "@/components/ui/context-menu";
import { DropdownMenuItem, DropdownMenuShortcut } from "@/components/ui/dropdown-menu";
import { useI18n } from "@/i18n/provider";
import type { StaticMessageKey } from "@/i18n/translate";
import type { TimelineElement } from "@/timeline";
import type { FineTrimKind } from "@/timeline/fine-trim";
import { useFineTrimStore } from "@/timeline/fine-trim-store";
import { FINE_TRIM_NAMES } from "@/timeline/fine-trim-text";
import { isTransitionPart } from "@/timeline/transition-link";
import { cn } from "@/utils/ui";

/** The cut between two clips, a clip's content, or a whole clip, with the arrows on what moves. */
const ICON_PATHS: Record<FineTrimKind, string> = {
	roll: "M12 4v16M8 8l-4 4 4 4M16 8l4 4-4 4",
	slip: "M3 5v14M21 5v14M7 12h10M9.5 9.5 7 12l2.5 2.5M14.5 9.5 17 12l-2.5 2.5",
	slide: "M9 5h6v14H9zM5.5 9 2.5 12l3 3M18.5 9l3 3-3 3",
};

export function FineTrimIcon({ kind, className }: { kind: FineTrimKind; className?: string }) {
	return (
		<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" className={cn("size-4 shrink-0", className)}>
			<path d={ICON_PATHS[kind]} />
		</svg>
	);
}

type ToolAction = "pointer-tool" | "roll-tool" | "slip-tool" | "slide-tool";

/** The pointers a person can have, the normal one first. */
export const FINE_TRIM_TOOLS: ReadonlyArray<{ tool: FineTrimKind | null; action: ToolAction; nameKey: StaticMessageKey; hintKey: StaticMessageKey }> = [
	{ tool: null, action: "pointer-tool", nameKey: "fineTrim.pointer", hintKey: "fineTrim.pointerHint" },
	{ tool: "roll", action: "roll-tool", nameKey: FINE_TRIM_NAMES.roll, hintKey: "fineTrim.rollHint" },
	{ tool: "slip", action: "slip-tool", nameKey: FINE_TRIM_NAMES.slip, hintKey: "fineTrim.slipHint" },
	{ tool: "slide", action: "slide-tool", nameKey: FINE_TRIM_NAMES.slide, hintKey: "fineTrim.slideHint" },
];

/** The tools that can do something with a clip: none for a transition part, no Slip without a recording. */
export function toolsForClip(element: TimelineElement) {
	if (isTransitionPart(element)) return [];
	const hasRecording = element.sourceDuration !== undefined || element.type === "video" || element.type === "audio";
	return FINE_TRIM_TOOLS.filter(({ tool }) => tool !== null && (tool !== "slip" || hasRecording));
}

/** Picked from a menu, a tool that is on stays on (its key would turn it off). */
function pickTool({ tool, action }: (typeof FINE_TRIM_TOOLS)[number]): void {
	if (useFineTrimStore.getState().tool !== tool) invokeAction(action);
}

/** One pointer in the toolbar's menu, with what it does and its key. */
export function FineTrimToolItem({ entry }: { entry: (typeof FINE_TRIM_TOOLS)[number] }) {
	const { t } = useI18n();
	const on = useFineTrimStore((state) => state.tool === entry.tool);
	const shortcut = useActionShortcut(entry.action);
	return (
		<DropdownMenuItem
			role="menuitemradio"
			aria-checked={on}
			data-fine-trim-pick={entry.tool ?? "pointer"}
			icon={entry.tool ? <FineTrimIcon kind={entry.tool} /> : <HugeiconsIcon icon={Cursor01Icon} />}
			className={cn("items-start", on && "bg-accent")}
			onSelect={() => pickTool(entry)}
		>
			<span className="flex min-w-0 flex-col">
				<span className={cn(on && "font-medium")}>{t(entry.nameKey)}</span>
				<span className="text-muted-foreground text-xs">{t(entry.hintKey)}</span>
			</span>
			{shortcut ? <DropdownMenuShortcut>{shortcut}</DropdownMenuShortcut> : null}
		</DropdownMenuItem>
	);
}

function ClipToolItem({ entry }: { entry: (typeof FINE_TRIM_TOOLS)[number] }) {
	const { t } = useI18n();
	const shortcut = useActionShortcut(entry.action);
	return (
		<ContextMenuItem
			data-fine-trim-pick={entry.tool}
			icon={entry.tool && <FineTrimIcon kind={entry.tool} />}
			textRight={shortcut}
			onClick={(event: React.MouseEvent) => {
				event.stopPropagation();
				pickTool(entry);
			}}
		>
			{t(entry.nameKey)}
		</ContextMenuItem>
	);
}

/** The tools in a clip's menu: opening the menu selected the clip, so the arrows move it right away. */
export function ClipFineTrimMenu({ element, disabled }: { element: TimelineElement; disabled: boolean }) {
	const { t } = useI18n();
	return (
		<ContextMenuSub>
			<ContextMenuSubTrigger icon={<FineTrimIcon kind="roll" />} disabled={disabled} data-fine-trim-menu>
				{t("fineTrim.menu")}
			</ContextMenuSubTrigger>
			<ContextMenuSubContent className="w-64">
				{toolsForClip(element).map((entry) => <ClipToolItem key={entry.action} entry={entry} />)}
			</ContextMenuSubContent>
		</ContextMenuSub>
	);
}

/** The tool that is on, above the track names where it stays in view; a press goes back to the normal pointer. */
export function FineTrimToolMark({ narrow = false }: { narrow?: boolean }) {
	const { t } = useI18n();
	const tool = useFineTrimStore((state) => state.tool);
	if (!tool) return null;
	const name = t(FINE_TRIM_NAMES[tool]);
	const label = t("fineTrim.leaveTool", { tool: name });
	return (
		<button
			type="button"
			data-fine-trim-on={tool}
			aria-label={label}
			title={label}
			onClick={() => invokeAction("pointer-tool")}
			className="bg-primary text-primary-foreground hover:bg-primary/90 focus-visible:ring-ring flex size-full items-center gap-1 overflow-hidden px-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset"
		>
			{!narrow && <FineTrimIcon kind={tool} />}
			<span className="line-clamp-3 min-w-0 flex-1 text-[10px] leading-3 font-medium">{name}</span>
			<HugeiconsIcon icon={Cancel01Icon} className="size-3 shrink-0" />
		</button>
	);
}
