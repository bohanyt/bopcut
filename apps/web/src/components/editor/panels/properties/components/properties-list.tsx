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

/** Longest a jump's smooth scroll is waited for where the browser does not say it ended. */
const JUMP_SETTLE_MS = 700;

/**
 * A clip's properties as one list, as Premiere Pro's and After Effects' Effect Controls show them: each
 * part (Transform, Animation, Audio…) under the one before. The icons beside it jump to a part and mark
 * the one at the top of the view. That part is remembered per kind of clip, as a tab was: the next clip
 * of that kind opens on it, and a request from elsewhere (the timeline's effects badge) jumps to it.
 */
export function PropertiesList({ parts, elementId, trackId, remembered, onInView, wrap }: {
	parts: PropertiesTabDef[];
	elementId: string;
	trackId: string;
	/** The part last at the top for this kind of clip, or one asked for. */
	remembered: string | undefined;
	onInView: (partId: string) => void;
	/** The parts as shown (a locked clip's cannot be edited). */
	wrap: (content: ReactNode) => ReactNode;
}) {
	const { t } = useI18n();
	const scroller = useRef<HTMLDivElement>(null);
	const [inView, setInView] = useState(parts[0]?.id);
	// The part last reported, so a remembered part that is only our own report does not jump again.
	const reported = useRef<string | null>(null);
	// While a jump scrolls, the parts it passes are not reported.
	const jumping = useRef<string | null>(null);

	const partElement = (id: string) => scroller.current?.querySelector<HTMLElement>(`[data-properties-part="${id}"]`) ?? null;
	const show = (id: string) => {
		setInView(id);
		if (reported.current === id) return;
		reported.current = id;
		onInView(id);
	};
	const jump = ({ id, smooth }: { id: string; smooth: boolean }) => {
		const box = scroller.current;
		const part = partElement(id);
		if (!box || !part) return;
		const animate = smooth && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
		jumping.current = animate ? id : null;
		box.scrollTo({ top: part.offsetTop, behavior: animate ? "smooth" : "auto" });
		show(id);
		if (!animate) return;
		const settle = () => {
			box.removeEventListener("scrollend", settle);
			if (jumping.current === id) jumping.current = null;
		};
		box.addEventListener("scrollend", settle);
		window.setTimeout(settle, JUMP_SETTLE_MS);
	};
	// The part at the top of the view; at the very end, the last one, however short it is.
	const spy = () => {
		const box = scroller.current;
		if (!box || jumping.current || parts.length === 0) return;
		const scrolls = box.scrollHeight > box.clientHeight + 2;
		if (scrolls && box.scrollTop + box.clientHeight >= box.scrollHeight - 2) {
			show(parts[parts.length - 1].id);
			return;
		}
		let current = parts[0].id;
		for (const part of parts) {
			const element = partElement(part.id);
			if (element && element.offsetTop <= box.scrollTop + 8) current = part.id;
		}
		show(current);
	};

	// Another clip: open on the part remembered for its kind, without a scroll to watch.
	const openOn = useEffectEvent(() => {
		const id = remembered && parts.some((part) => part.id === remembered) ? remembered : parts[0]?.id;
		if (id) jump({ id, smooth: false });
	});
	// Only when the clip changes; the remembered part is followed below.
	useLayoutEffect(() => openOn(), [elementId]);
	// A part asked for from elsewhere: jump there.
	const goTo = useEffectEvent((id: string | undefined) => {
		if (!id || id === reported.current || !parts.some((part) => part.id === id)) return;
		jump({ id, smooth: true });
	});
	useEffect(() => goTo(remembered), [remembered]);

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
									onClick={() => jump({ id: part.id, smooth: true })}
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
					<section key={part.id} data-properties-part={part.id} aria-label={t(part.labelKey)}>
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
