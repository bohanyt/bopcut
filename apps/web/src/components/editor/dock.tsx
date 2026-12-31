import { Fragment, type KeyboardEvent, type PointerEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { editingTimelineSize, usePanelStore } from "@/editor/panel-store";
import { DOCK_PANELS, type DockGroup, type DockNode, type DockPanel, type DockSide, landing, neighborOf, panelsIn, type Rect, sideAt, leastWithHidden, sizesWithHidden, timelineColumn, withTimeline } from "@/editor/panel-tree";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { isKeyForFocusedControl } from "@/utils/browser";
import { cn } from "@/utils/ui";

const ARROWS: Record<string, Exclude<DockSide, "middle">> = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "above", ArrowDown: "below" };
/** A press that moves less than this, in pixels, is a click. */
const SLACK = 6;

const placeOf = (panel: DockPanel) => document.querySelector<HTMLElement>(`[data-dock="${panel}"]`);
const rectOf = (element: Element): Rect => {
	const { left, top, width, height } = element.getBoundingClientRect();
	return { left, top, width, height };
};

const layoutKey = () => {
	const { layout } = usePanelStore.getState();
	return layout === "preview-right" ? ("right" as const) : layout;
};
const isEditingNow = (editor: { project: { getActiveOrNull(): { metadata: { mode?: string } } | null } }) => editor.project.getActiveOrNull()?.metadata.mode === "editing";

/** The height of the timeline in the arrangement in place, in percent of the panels: the first move starts from it. */
function timelineShare(isEditing: boolean) {
	const { layout, panels, rightPanels, monitorPanels, editingTimeline } = usePanelStore.getState();
	const own = editingTimeline[layoutKey()];
	if (isEditing) return own ?? editingTimelineSize();
	return layout === "monitors" ? 100 - monitorPanels.top : layout === "preview-right" ? rightPanels.timeline : panels.timeline;
}

/** How the script stands in the preview's place, as it is drawn now. Nothing when it is closed or has a place of its own. */
function scriptInPreview() {
	const { dock } = usePanelStore.getState();
	const [script, preview] = [placeOf("script"), placeOf("preview")];
	if (!script || !preview || (dock && panelsIn(dock).includes("script"))) return undefined;
	const [own, other] = [rectOf(script), rectOf(preview)];
	const isBeside = own.left + own.width <= other.left;
	return { isBeside, share: 100 * (isBeside ? own.width / (own.width + other.width) : own.height / (own.height + other.height)) };
}

/**
 * The place of a panel, with a grip at the middle of its top edge. Pulled over another panel, it takes that
 * one's place or goes beside it. With the arrow keys it trades places with the panel on that side.
 */
export function DockPlace({ panel, children }: { panel: DockPanel; children: ReactNode }) {
	const { t } = useI18n();
	// The preview would be made anew while its frames are written.
	const isExportRunning = useEditor((editor) => editor.renderer.isExportRunning());
	const press = useRef<{ x: number; y: number; isDrag: boolean } | null>(null);
	const [target, setTarget] = useState<{ onto: DockPanel; side: DockSide; rect: Rect } | null>(null);
	const [isDragging, setIsDragging] = useState(false);

	const end = () => {
		press.current = null;
		setTarget(null);
		setIsDragging(false);
	};
	// The grip goes while an export runs, and with it the end of a pull.
	useEffect(() => {
		if (!isExportRunning) return;
		press.current = null;
		setTarget(null);
		setIsDragging(false);
	}, [isExportRunning]);
	useEffect(() => {
		if (!isDragging) return;
		const cancel = (event: globalThis.KeyboardEvent) => {
			if (event.key !== "Escape") return;
			event.preventDefault();
			event.stopImmediatePropagation();
			press.current = null;
			setTarget(null);
			setIsDragging(false);
		};
		window.addEventListener("keydown", cancel, true);
		return () => window.removeEventListener("keydown", cancel, true);
	}, [isDragging]);

	// The height of ordinary projects, in footage work too: that one puts its own in place when the groups are drawn.
	const move = (onto: DockPanel, side: DockSide) => {
		// The script and the preview share a place until one of them moves, or another panel goes to one of them.
		const script = [panel, onto].some((one) => one === "script" || one === "preview") ? scriptInPreview() : undefined;
		usePanelStore.getState().moveDockPanel({ panel, onto, side, timeline: timelineShare(false), script });
	};
	const targetAt = (x: number, y: number) => {
		const place = document.elementsFromPoint(x, y).map((element) => element.closest<HTMLElement>("[data-dock]")).find(Boolean);
		const onto = place?.dataset.dock as DockPanel | undefined;
		if (!place || !onto || onto === panel) return null;
		const rect = rectOf(place);
		return { onto, side: sideAt({ x, y }, rect), rect };
	};
	const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
		const now = press.current;
		if (!now) return;
		if (!now.isDrag && Math.hypot(event.clientX - now.x, event.clientY - now.y) < SLACK) return;
		if (!now.isDrag) {
			now.isDrag = true;
			setIsDragging(true);
		}
		const next = targetAt(event.clientX, event.clientY);
		setTarget((was) => (was?.onto === next?.onto && was?.side === next?.side ? was : next));
	};
	const onPointerUp = (event: PointerEvent<HTMLButtonElement>) => {
		const next = press.current?.isDrag ? targetAt(event.clientX, event.clientY) : null;
		end();
		if (next) move(next.onto, next.side);
	};
	const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
		const side = ARROWS[event.key];
		// After a click the arrows stay the editor's: they step frames.
		if (!side || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || !isKeyForFocusedControl({ element: event.currentTarget, key: event.key.slice(5).toLowerCase() })) return;
		event.preventDefault();
		event.stopPropagation();
		if (event.repeat) return;
		const rects: Partial<Record<DockPanel, Rect>> = {};
		for (const one of DOCK_PANELS) {
			const place = placeOf(one);
			if (place) rects[one] = rectOf(place);
		}
		const onto = neighborOf(rects, panel, side);
		if (!onto) return;
		move(onto, "middle");
		// The panels are made anew: the keyboard stays on the grip of the one that moved.
		requestAnimationFrame(() => placeOf(panel)?.querySelector<HTMLElement>("[data-dock-grip]")?.focus());
	};

	const lit = target && landing(target.rect, target.side);
	return (
		<div data-dock={panel} className={cn("group/dock relative size-full min-h-0 min-w-0", isDragging && "opacity-60")}>
			{children}
			{!isExportRunning && (
				<button
					type="button"
					data-dock-grip
					data-control-keys="arrows"
					aria-label={t(`editor.movePanel.${panel}`)}
					title={t(`editor.movePanel.${panel}`)}
					className={cn(
						// Without a pointer over the panel it is not there: a finger meets what is below it.
						"pointer-events-none absolute top-0 left-1/2 z-20 flex h-2 w-12 -translate-x-1/2 items-center justify-center rounded-b opacity-0 transition-opacity group-hover/dock:pointer-events-auto group-hover/dock:opacity-100 pointer-coarse:hidden focus-visible:opacity-100 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-hidden motion-reduce:transition-none",
						isDragging ? "cursor-grabbing opacity-100" : "cursor-grab",
					)}
					onPointerDown={(event) => {
						if (event.button !== 0) return;
						press.current = { x: event.clientX, y: event.clientY, isDrag: false };
						event.currentTarget.setPointerCapture(event.pointerId);
					}}
					onPointerMove={onPointerMove}
					onPointerUp={onPointerUp}
					onPointerCancel={end}
					onLostPointerCapture={end}
					onKeyDown={onKeyDown}
				>
					<span className="bg-muted-foreground/60 h-1 w-9 rounded-full" />
				</button>
			)}
			{/* Over all panels, not only over this one. */}
			{lit && createPortal(<div aria-hidden data-dock-landing className="border-primary bg-primary/20 pointer-events-none fixed z-50 rounded-sm border-2" style={lit} />, document.body)}
		</div>
	);
}

/**
 * The arrangement a person made, as groups in each other. Its sizes are read when it mounts, and kept as they are pulled.
 * `preview` brings its own place, as the script may stand in it too; `script` is null while it is closed or stands there.
 */
export function DockGroups({ panels }: { panels: Record<DockPanel, ReactNode> }) {
	const { t } = useI18n();
	// Footage work has a taller timeline than other projects, here too.
	const isEditing = useEditor(isEditingNow);
	const isScriptOpen = panels.script !== null;
	// Read again when the script opens or closes: the groups take the sizes anew then.
	// biome-ignore lint/correctness/useExhaustiveDependencies: isScriptOpen is the moment to read them
	const tree = useMemo(() => {
		const { dock } = usePanelStore.getState();
		return dock && isEditing ? withTimeline(dock, timelineShare(true)) : dock;
	}, [isEditing, isScriptOpen]);
	const column = tree && isEditing ? timelineColumn(tree) : null;
	const keepSizes = (group: DockGroup, path: number[], shown: number[]) => {
		const sizes = isScriptOpen ? shown : sizesWithHidden(group, shown, "script");
		if (sizes.length !== group.parts.length) return;
		const { setDockSizes, setEditingTimeline, setSizesBesideTimeline } = usePanelStore.getState();
		if (!column || path.join() !== column.path.join()) return setDockSizes(path, sizes);
		setEditingTimeline({ layout: layoutKey(), size: sizes[column.part] });
		setSizesBesideTimeline(sizes);
	};
	const draw = (node: DockNode, path: number[]): ReactNode =>
		typeof node === "string" ? (
			node === "preview" ? panels.preview : <DockPlace panel={node}>{panels[node]}</DockPlace>
		) : (
			<ResizablePanelGroup
				direction={node.row ? "horizontal" : "vertical"}
				className="size-full gap-(--work-gap)"
				onLayout={(sizes) => keepSizes(node, path, sizes)}
			>
				{node.parts.map((part, i) => {
					const isHidden = (at: number) => !isScriptOpen && node.parts[at]?.node === "script";
					if (isHidden(i)) return null;
					const others = node.parts.reduce((sum, { size }, at) => sum + (isHidden(at) ? 0 : size), 0);
					return (
						<Fragment key={i}>
							{i > (isHidden(0) ? 1 : 0) && <ResizableHandle withHandle aria-label={t("editor.resizePanels")} />}
							<ResizablePanel id={[...path, i].join("-")} order={i} defaultSize={(part.size / others) * 100} minSize={leastWithHidden(node, isScriptOpen ? null : "script")} className="min-h-0 min-w-0">
								{draw(part.node, [...path, i])}
							</ResizablePanel>
						</Fragment>
					);
				})}
			</ResizablePanelGroup>
		);
	return <div className="size-full px-(--work-pad) pb-(--work-pad)">{tree && draw(tree, [])}</div>;
}
