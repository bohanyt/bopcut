"use client";

import { type ReactNode, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { useI18n } from "@/i18n/provider";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Section, SectionHeader, SectionTitle } from "@/components/section";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/utils/ui";
import type { PropertiesTabDef } from "../registry";
import { InPropertiesList } from "../in-list";

/** Longest a jump's scroll is waited for where the browser does not say it ended. */
const JUMP_SETTLE_MS = 700;

/**
 * A clip's properties as one list, as Premiere Pro's and After Effects' Effect Controls show them: each
 * part (Transform, Animation, Audio…) under the one before. The icons beside it jump to a part and mark
 * the one at the top of the view. That part is remembered per kind of clip, as a tab was: the next clip
 * of that kind opens on it, and a part asked for from elsewhere (the timeline's effects badge) is
 * scrolled to. A part that changes what the preview's handles edit (Masks) is remembered only when it is
 * chosen, by its icon or a click in it, so scrolling past it never takes the clip's handles away. Chosen,
 * it stays so while any of it is in view: neither its own rows growing nor a scroll to them takes the
 * mask's handles away, and working in another part does.
 */
export function PropertiesList({ parts, elementId, trackId, opening, remembered, request, onInView, wrap }: {
	parts: PropertiesTabDef[];
	elementId: string;
	trackId: string;
	/** The part a clip opens on: the remembered one, or the kind's default. */
	opening: string;
	/** The part stored for this kind of clip, which may not be one of this clip's. */
	remembered: string | undefined;
	/** The last part asked for from outside the panel, for this kind of clip. */
	request: { tabId: string; at: number } | null;
	onInView: (partId: string) => void;
	/** The parts as shown (a locked clip's cannot be edited). */
	wrap: (content: ReactNode) => ReactNode;
}) {
	const { t } = useI18n();
	const scroller = useRef<HTMLDivElement>(null);
	const [inView, setInView] = useState(opening);
	// The part the store holds as far as this list knows, so the same part is not written again.
	const stored = useRef<string | undefined>(remembered);
	// A jump still scrolling: the parts it passes are not reported.
	const landing = useRef<object | null>(null);

	const partElement = (id: string) => scroller.current?.querySelector<HTMLElement>(`[data-properties-part="${id}"]`) ?? null;
	const show = ({ id, remember }: { id: string; remember: boolean }) => {
		setInView(id);
		if (!remember || stored.current === id) return;
		stored.current = id;
		onInView(id);
	};
	// The part at the top of the view; at the very end, the last one, however short it is.
	const spy = () => {
		const box = scroller.current;
		if (!box || landing.current || parts.length === 0) return;
		const chosen = parts.find((part) => part.changesCanvas && part.id === stored.current);
		const kept = chosen && partElement(chosen.id);
		if (kept && kept.offsetTop < box.scrollTop + box.clientHeight && kept.offsetTop + kept.offsetHeight > box.scrollTop) {
			setInView(chosen.id);
			return;
		}
		let current = parts[0];
		const scrolls = box.scrollHeight > box.clientHeight + 2;
		if (scrolls && box.scrollTop + box.clientHeight >= box.scrollHeight - 2) current = parts[parts.length - 1];
		else for (const part of parts) {
			const element = partElement(part.id);
			if (element && element.offsetTop <= box.scrollTop + 8) current = part;
		}
		show({ id: current.id, remember: !current.changesCanvas });
	};
	const jump = ({ id, smooth, remember }: { id: string; smooth: boolean; remember: boolean }) => {
		const box = scroller.current;
		const part = partElement(id);
		if (!box || !part) return;
		const animate = smooth && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
		// Where the scroll stops: a part near the end cannot reach the top.
		const top = Math.max(0, Math.min(part.offsetTop, box.scrollHeight - box.clientHeight));
		const token = {};
		landing.current = token;
		let timer = 0;
		const settle = () => {
			box.removeEventListener("scrollend", settle);
			window.clearTimeout(timer);
			if (landing.current !== token) return;
			landing.current = null;
			// Scrolled by hand while it ran: the view, not the jump, says which part is at the top.
			if (Math.abs(box.scrollTop - top) > 2) spy();
		};
		box.addEventListener("scrollend", settle);
		timer = window.setTimeout(settle, JUMP_SETTLE_MS);
		box.scrollTo({ top: part.offsetTop, behavior: animate ? "smooth" : "auto" });
		show({ id, remember });
	};

	// Another clip: open on its part without a scroll to watch, and without storing a default for the kind.
	const openOn = useEffectEvent(() => {
		stored.current = remembered;
		jump({ id: opening, smooth: false, remember: false });
	});
	useLayoutEffect(() => openOn(), [elementId]);
	// A part asked for from elsewhere, even the one already stored: scroll there. An ask made before
	// this list was shown is already its opening part.
	const seen = useRef(request?.at);
	const goTo = useEffectEvent(() => {
		if (!request || request.at === seen.current) return;
		seen.current = request.at;
		if (!parts.some((part) => part.id === request.tabId)) return;
		stored.current = request.tabId;
		jump({ id: request.tabId, smooth: true, remember: false });
	});
	useEffect(() => goTo(), [request?.at]);
	useEffect(() => () => { landing.current = null; }, []);

	return (
		<>
			<TooltipProvider delayDuration={0}>
				<div data-properties-tabs className="flex shrink-0 flex-col gap-0.5 border-r p-1 scrollbar-hidden overflow-y-auto">
					{parts.map((part) => (
						<Tooltip key={part.id}>
							<TooltipTrigger asChild>
								<Button
									variant={part.id === inView ? "secondary" : "ghost"}
									size="icon"
									aria-label={t(part.labelKey)}
									aria-current={part.id === inView ? "location" : undefined}
									data-properties-jump={part.id}
									onClick={() => jump({ id: part.id, smooth: true, remember: true })}
									className={cn("h-8 w-8 shrink-0", part.id !== inView && "text-muted-foreground")}
								>
									{part.icon}
								</Button>
							</TooltipTrigger>
							<TooltipContent side="right">{t(part.labelKey)}</TooltipContent>
						</Tooltip>
					))}
				</div>
			</TooltipProvider>
			<ScrollArea ref={scroller} onScroll={spy} className="relative flex-1 scrollbar-hidden" data-properties-list>
				<InPropertiesList.Provider value>
				{wrap(parts.map((part) => (
					// Working in a part chooses it, as a click on a tab did.
					<section
						key={part.id}
						data-properties-part={part.id}
						aria-label={t(part.labelKey)}
						onPointerDownCapture={() => show({ id: part.id, remember: true })}
						onFocusCapture={() => show({ id: part.id, remember: true })}
					>
						{/* A part whose content has no title of its own gets one here. */}
						{!part.titled && (
							<Section showBottomBorder={false}>
								<SectionHeader>
									<SectionTitle>{t(part.labelKey)}</SectionTitle>
								</SectionHeader>
							</Section>
						)}
						{part.content({ trackId })}
					</section>
				)))}
				</InPropertiesList.Provider>
			</ScrollArea>
		</>
	);
}
