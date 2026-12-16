"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { toast } from "sonner";
import { HugeiconsIcon } from "@hugeicons/react";
import { Cancel01Icon, Delete02Icon, Image02Icon, Search01Icon, UploadIcon } from "@hugeicons/core-free-icons";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { IconTooltip } from "@/components/ui/icon-tooltip";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import { mediaIdsInScenes } from "@/core/managers/media-manager";
import { useEditor } from "@/editor/use-editor";
import { importLuts } from "@/effects/lut/import-luts";
import { lutFileOf } from "@/effects/lut/lut-file";
import { useCommittedRef } from "@/hooks/use-committed-ref";
import { localizeErrorDetail } from "@/i18n/error-details";
import { useI18n } from "@/i18n/provider";
import { isLutFile } from "@/media/media-utils";
import type { MediaAsset } from "@/media/types";
import { nameOrder } from "@/utils/string";
import { cn } from "@/utils/ui";

const COLUMNS = 3;
/** More LUTs than this fit in no one look: a search field comes above them. */
const SEARCH_FROM = 10;

/** A LUT's name as people call it: the ending says nothing here, where every file has it. */
const nameOf = ({ name }: { name: string }) => name.replace(/\.cube$/i, "") || name;

/**
 * The LUT an effect uses: chosen among the project's, imported from a file (and then used at once), or taken off.
 * LUTs are not in Media, so this is also where one nothing uses is removed from the project.
 */
export function LutField({ label, value, onPreview, onCommit }: {
	label: string;
	/** The LUT's media id, or "" for none. */
	value: string;
	onPreview: (value: string) => void;
	onCommit: () => void;
}) {
	const { t } = useI18n();
	const editor = useEditor();
	const assets = useEditor((e) => e.media.getAssets());
	const failure = useEditor((e) => (value ? e.media.getMissingMedia().find(({ id }) => id === value) : undefined));
	const loading = useEditor((e) => {
		const projectId = e.project.getActiveOrNull()?.metadata.id;
		return projectId !== undefined && !e.media.isProjectMediaLoaded({ projectId });
	});
	const luts = useMemo(() => assets.filter(({ type }) => type === "lut").sort((a, b) => nameOrder.compare(a.name, b.name)), [assets]);
	const chosen = luts.find(({ id }) => id === value);
	const { unreadable, readAgain } = useUnreadable(chosen);

	const [open, setOpen] = useState(false);
	const [importing, setImporting] = useState(false);
	const [imported, setImported] = useState<object | null>(null);
	const inputRef = useRef<HTMLInputElement>(null);
	const triggerRef = useRef<HTMLButtonElement>(null);
	const latest = useCommittedRef({ value, onPreview });
	const mounted = useRef(false);
	useEffect(() => {
		mounted.current = true;
		return () => { mounted.current = false; };
	}, []);
	// The button that asked for the file is gone once its LUT is in: the keyboard goes on from the LUT.
	useEffect(() => {
		const { activeElement, body } = document;
		if (imported && (!activeElement || activeElement === body)) triggerRef.current?.focus({ preventScroll: true });
	}, [imported]);

	const choose = (id: string) => {
		if (id === value) return;
		onPreview(id);
		onCommit();
	};
	const importFiles = async (files: File[]) => {
		setImporting(true);
		try {
			const { luts: [first], added } = await importLuts({ editor, files });
			if (!first) return;
			// Another clip was selected meanwhile: the LUT is in the project, and this effect stays as it was.
			if (!mounted.current) {
				toast.info(t("media.lutAddedNamed", { name: first.name }));
				return;
			}
			// The settings as they are now: others may have changed while the file was read.
			if (first.id === latest.current.value) return;
			latest.current.onPreview(first.id);
			editor.timeline.commitPreview({ along: added });
			setImported({});
		} finally {
			if (mounted.current) setImporting(false);
		}
	};
	const pickFiles = () => {
		setOpen(false);
		inputRef.current?.click();
	};
	const retry = () => {
		const projectId = editor.project.getActiveOrNull()?.metadata.id;
		if (chosen) readAgain();
		else if (failure && projectId) void editor.media.retryMissingMedia({ projectId, failures: [failure] });
	};

	const missing = value !== "" && !chosen && !loading;
	const problem = missing
		// A file never found in storage is listed under the name of the clip that uses it.
		? (failure && isLutFile(failure) ? t("properties.lutMissingNamed", { name: nameOf(failure) }) : t("properties.lutMissing"))
		: chosen && unreadable !== null ? t("properties.lutUnreadable", { name: nameOf(chosen) }) : null;
	const takeOff = t("properties.lutOff");

	return (
		<div className="flex flex-col gap-2" data-lut-field="" aria-busy={importing || undefined}>
			{problem && (
				<div role="status" data-lut-problem="" className="border-destructive/40 bg-destructive/5 flex flex-col gap-2 rounded-md border p-2.5 text-xs">
					<p className="font-medium break-words">{problem}</p>
					{chosen && unreadable && <p className="text-muted-foreground break-words">{localizeErrorDetail(unreadable, t)}</p>}
					<div className="flex flex-wrap gap-1.5">
						{(chosen || failure) && <Button variant="outline" size="sm" className="text-xs" onClick={retry}>{t("common.retry")}</Button>}
						<Button variant="outline" size="sm" className="text-xs" onClick={() => choose("")}>{takeOff}</Button>
					</div>
				</div>
			)}
			{value !== "" && !chosen && loading ? (
				<p className="text-muted-foreground flex h-12 items-center gap-2 text-xs"><Spinner />{t("common.loading")}</p>
			) : luts.length > 0 ? (
				<div className="flex items-center gap-1">
					<Popover open={open} onOpenChange={setOpen}>
						<PopoverTrigger
							ref={triggerRef}
							aria-label={`${label}: ${chosen ? nameOf(chosen) : t("properties.lutChoose")}`}
							title={chosen?.name}
							data-lut-trigger=""
							className="border-border bg-accent focus-visible:border-primary flex h-12 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md border p-1 pr-2.5 text-left text-sm outline-hidden"
						>
							<LutPicture lut={chosen} className="size-9.5 rounded-sm" />
							<span className={cn("min-w-0 flex-1 truncate", !chosen && "text-muted-foreground")}>{chosen ? nameOf(chosen) : t("properties.lutChoose")}</span>
							<ChevronDown className="size-3 shrink-0 opacity-50" />
						</PopoverTrigger>
						{/* Below the field, so the preview beside the panel stays in sight while looks are compared. */}
						<PopoverContent side="bottom" align="end" collisionPadding={8} className="w-80 max-w-[calc(100vw-1rem)] p-0" onOpenAutoFocus={focusChosen}>
							<LutChoices luts={luts} value={value} onChoose={choose} onImport={pickFiles} importing={importing} />
						</PopoverContent>
					</Popover>
					{value !== "" && !problem && (
						<IconTooltip label={takeOff}>
							<Button variant="ghost" size="icon" aria-label={takeOff} onClick={() => choose("")}>
								<HugeiconsIcon icon={Cancel01Icon} />
							</Button>
						</IconTooltip>
					)}
				</div>
			) : (
				!problem && <p className="text-muted-foreground text-xs">{t("properties.lutEmpty")}</p>
			)}
			{(!chosen || problem) && <ImportButton importing={importing} main={luts.length === 0} onClick={pickFiles} />}
			<input
				ref={inputRef}
				type="file"
				accept=".cube"
				multiple
				className="hidden"
				aria-hidden
				tabIndex={-1}
				onChange={({ currentTarget }) => {
					const files = [...(currentTarget.files ?? [])];
					// The same file can be picked again after it was refused and mended.
					currentTarget.value = "";
					if (files.length) void importFiles(files);
				}}
			/>
		</div>
	);
}

/** Why the LUT's file cannot be read, or null. The preview reads the same file through the same reader, so this reads nothing twice. */
function useUnreadable(lut: MediaAsset | undefined): { unreadable: string | null; readAgain: () => void } {
	const [result, setResult] = useState<{ file: MediaAsset["file"]; reason: string } | null>(null);
	const [attempt, setAttempt] = useState(0);
	const id = lut?.id;
	const file = lut?.file;
	useEffect(() => {
		if (!id || !file) return;
		let current = true;
		lutFileOf({ id, file }).read().then(
			() => { if (current) setResult(null); },
			(error) => { if (current) setResult({ file, reason: error instanceof Error ? error.message : String(error) }); },
		);
		return () => { current = false; };
	}, [id, file, attempt]);
	return { unreadable: file && result?.file === file ? result.reason : null, readAgain: () => setAttempt((count) => count + 1) };
}

function ImportButton({ importing, main, onClick }: { importing: boolean; main: boolean; onClick: () => void }) {
	const { t } = useI18n();
	return (
		<Button variant={main ? "default" : "outline"} size="sm" className="w-full" disabled={importing} onClick={onClick} data-lut-import="">
			{importing ? <Spinner /> : <HugeiconsIcon icon={UploadIcon} />}
			{t(importing ? "properties.lutImporting" : "properties.lutImport")}
		</Button>
	);
}

function LutPicture({ lut, className }: { lut: MediaAsset | undefined; className?: string }) {
	return lut?.thumbnailUrl ? (
		<img src={lut.thumbnailUrl} alt="" loading="lazy" draggable={false} className={cn("shrink-0 object-cover", className)} />
	) : (
		<span className={cn("bg-muted text-muted-foreground flex shrink-0 items-center justify-center", className)}>
			<HugeiconsIcon icon={Image02Icon} className="size-4" />
		</span>
	);
}

/** The list opens on the LUT in use, scrolled into sight, and not in the search field (which brings up a phone's keyboard). */
function focusChosen(event: Event): void {
	event.preventDefault();
	(event.currentTarget as HTMLElement | null)?.querySelector<HTMLElement>("[data-lut][tabindex='0']")?.focus();
}

/**
 * The project's LUTs by picture and name. One click uses a LUT and the list stays, so looks can be compared one
 * after another. Arrows move over the pictures; Tab goes from one to its Remove button and on to the import.
 */
export function LutChoices({ luts, value, onChoose, onImport, importing }: {
	luts: readonly MediaAsset[];
	value: string;
	onChoose: (id: string) => void;
	onImport: () => void;
	importing: boolean;
}) {
	const { t } = useI18n();
	const editor = useEditor();
	const listId = useId();
	const scenes = useEditor((e) => e.scenes.getScenes());
	const used = useMemo(() => mediaIdsInScenes(scenes), [scenes]);
	const [search, setSearch] = useState("");
	const [current, setCurrent] = useState(value);
	const [focused, setFocused] = useState<{ id: string } | null>(null);
	const listRef = useRef<HTMLUListElement>(null);
	const query = search.trim().toLowerCase();
	const shown = query ? luts.filter(({ name }) => name.toLowerCase().includes(query)) : luts;
	// The one Tab reaches: the last one moved to, else the one in use, else the first.
	const reached = [current, value].find((id) => shown.some((lut) => lut.id === id)) ?? shown[0]?.id;

	useEffect(() => {
		if (focused) [...(listRef.current?.querySelectorAll<HTMLElement>("[data-lut]") ?? [])].find(({ dataset }) => dataset.lut === focused.id)?.focus();
	}, [focused]);
	const moveTo = (id: string) => {
		setCurrent(id);
		setFocused({ id });
	};

	const remove = (id: string) => {
		const projectId = editor.project.getActiveOrNull()?.metadata.id;
		if (!projectId || used.has(id)) return;
		const at = shown.findIndex((lut) => lut.id === id);
		const next = shown[at + 1] ?? shown[at - 1];
		editor.media.removeMediaAsset({ projectId, id });
		if (next) moveTo(next.id);
	};
	const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
		const steps: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -COLUMNS, ArrowDown: COLUMNS, Home: -index, End: shown.length - 1 - index };
		if (event.key === "Delete") {
			event.preventDefault();
			if (!event.repeat) remove(shown[index].id);
			return;
		}
		if (!(event.key in steps)) return;
		event.preventDefault();
		const next = shown[index + steps[event.key]];
		if (next) moveTo(next.id);
	};

	return (
		<div className="flex flex-col" data-lut-choices="">
			{luts.length >= SEARCH_FROM && (
				<div className="relative border-b px-3 py-1.5">
					<HugeiconsIcon icon={Search01Icon} className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 opacity-50" />
					<Input
						aria-label={t("properties.lutSearch")}
						aria-controls={listId}
						placeholder={t("properties.lutSearch")}
						value={search}
						onChange={(event) => setSearch(event.target.value)}
						size="xs"
						className="w-full border-none! bg-transparent pl-5 shadow-none!"
					/>
				</div>
			)}
			{shown.length === 0 && <p role="status" className="text-muted-foreground py-6 text-center text-sm">{t("properties.lutNoMatch")}</p>}
			<ul ref={listRef} id={listId} aria-label={t("properties.lutChoose")} className="grid max-h-80 grid-cols-3 gap-1 overflow-y-auto p-1.5" hidden={shown.length === 0}>
				{shown.map((lut, index) => {
					const isChosen = lut.id === value;
					const name = nameOf(lut);
					const isReached = lut.id === reached;
					return (
						<li key={lut.id} className="group/lut relative min-w-0">
							<button
								type="button"
								aria-pressed={isChosen}
								title={lut.name}
								tabIndex={isReached ? 0 : -1}
								data-lut={lut.id}
								className={cn(
									"hover:bg-popover-hover focus-visible:ring-ring flex w-full cursor-pointer flex-col gap-1 rounded-md p-1 text-left outline-none focus-visible:ring-2",
									isChosen && "bg-popover-hover",
								)}
								onFocus={() => setCurrent(lut.id)}
								onClick={() => onChoose(lut.id)}
								onKeyDown={(event) => onKeyDown(event, index)}
							>
								<LutPicture lut={lut} className={cn("aspect-square w-full rounded-sm", isChosen && "ring-primary ring-2")} />
								<span className="line-clamp-2 text-[11px] leading-tight break-words">{name}</span>
							</button>
							{/* One a clip or layer uses cannot go: the effect would be left without it. */}
							{!used.has(lut.id) && (
								<Button
									variant="background"
									size="icon"
									tabIndex={isReached ? 0 : -1}
									aria-label={t("properties.lutRemove", { name })}
									title={t("properties.lutRemove", { name })}
									className="absolute top-1.5 right-1.5 opacity-0 shadow-sm group-focus-within/lut:opacity-100 group-hover/lut:opacity-100 pointer-coarse:opacity-100"
									data-lut-remove={lut.id}
									onClick={() => remove(lut.id)}
								>
									<HugeiconsIcon icon={Delete02Icon} />
								</Button>
							)}
						</li>
					);
				})}
			</ul>
			<div className="border-t p-1.5">
				<ImportButton importing={importing} main={false} onClick={onImport} />
			</div>
		</div>
	);
}
