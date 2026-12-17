"use client";

import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { HugeiconsIcon } from "@hugeicons/react";
import { Cancel01Icon, Delete02Icon, Image02Icon, Search01Icon, UploadIcon } from "@hugeicons/core-free-icons";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { IconTooltip } from "@/components/ui/icon-tooltip";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import { useEditor } from "@/editor/use-editor";
import { useCommittedRef } from "@/hooks/use-committed-ref";
import { useI18n } from "@/i18n/provider";
import type { ImportedForSetting } from "@/media/import-for-setting";
import type { MediaAsset } from "@/media/types";
import { cn } from "@/utils/ui";

const COLUMNS = 3;
/** More files than this fit in no one look: a search field comes above them. */
const SEARCH_FROM = 10;

/** What differs between the kinds of files a setting can use. */
export type AssetKind = {
	/** What the file dialog offers. */
	accept: string;
	/** Several can be imported at once; the first is used. */
	multiple?: boolean;
	nameOf: (asset: { name: string }) => string;
	/** The small picture of one; null for none. */
	pictureOf: (asset: MediaAsset) => { src: string; whole?: boolean; style?: CSSProperties } | null;
	texts: {
		/** Beside the import button when the project has none. */
		empty?: string;
		choose: string; off: string; search: string; none: string;
		import: string; importing: string;
		/** Another clip was selected while it was imported. */
		added: (name: string) => string;
	};
	importFiles: (files: File[]) => Promise<ImportedForSetting>;
};

/** Something wrong with what is chosen, and what Retry does about it. */
export type AssetProblem = { text: string; detail?: string; retry?: () => void };

/**
 * A file of the project that a setting uses: chosen among those there by picture and name, imported (and then used
 * at once, in one Undo step), or taken off.
 */
export function AssetField({ label, value, assets, kind, problem, loading, placeholder, removal, onPreview, onCommit }: {
	label: string;
	/** Its media id, or "" for none. */
	value: string;
	/** Those that can be chosen, in their order. */
	assets: readonly MediaAsset[];
	kind: AssetKind;
	problem?: AssetProblem | null;
	/** The project's files are still being read, so one that is not there is not called missing. */
	loading: boolean;
	/** Instead of "choose one", when what it sets differs. */
	placeholder?: string;
	removal?: AssetRemoval;
	onPreview: (value: string) => void;
	onCommit: () => void;
}) {
	const { t } = useI18n();
	const editor = useEditor();
	const { texts, nameOf } = kind;
	const chosen = assets.find(({ id }) => id === value);

	const [open, setOpen] = useState(false);
	const [importing, setImporting] = useState(false);
	const [imported, setImported] = useState<object | null>(null);
	const inputRef = useRef<HTMLInputElement>(null);
	const triggerRef = useRef<HTMLButtonElement>(null);
	const latest = useCommittedRef({ value, placeholder, onPreview });
	const mounted = useRef(false);
	useEffect(() => {
		mounted.current = true;
		return () => { mounted.current = false; };
	}, []);
	// The button that asked for the file is gone once it is in: the keyboard goes on from the file.
	useEffect(() => {
		const { activeElement, body } = document;
		if (imported && (!activeElement || activeElement === body)) triggerRef.current?.focus({ preventScroll: true });
	}, [imported]);

	const choose = (id: string) => {
		if (id === value && placeholder === undefined) return;
		onPreview(id);
		onCommit();
	};
	const importFiles = async (files: File[]) => {
		setImporting(true);
		try {
			const { assets: [first], added } = await kind.importFiles(files);
			if (!first) return;
			// Another clip was selected meanwhile: the file is in the project, and this setting stays as it was.
			if (!mounted.current) {
				toast.info(texts.added(first.name));
				return;
			}
			// The settings as they are now: others may have changed while the file was read.
			if (first.id === latest.current.value && latest.current.placeholder === undefined) return;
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
	const name = chosen ? nameOf(chosen) : (placeholder ?? texts.choose);

	return (
		<div className="flex flex-col gap-2" data-asset-field="" aria-busy={importing || undefined}>
			{problem && (
				<div role="status" data-asset-problem="" className="border-destructive/40 bg-destructive/5 flex flex-col gap-2 rounded-md border p-2.5 text-xs">
					<p className="font-medium break-words">{problem.text}</p>
					{problem.detail && <p className="text-muted-foreground break-words">{problem.detail}</p>}
					<div className="flex flex-wrap gap-1.5">
						{problem.retry && <Button variant="outline" size="sm" className="text-xs" onClick={problem.retry}>{t("common.retry")}</Button>}
						<Button variant="outline" size="sm" className="text-xs" onClick={() => choose("")}>{texts.off}</Button>
					</div>
				</div>
			)}
			{value !== "" && !chosen && loading ? (
				<p className="text-muted-foreground flex h-12 items-center gap-2 text-xs"><Spinner />{t("common.loading")}</p>
			) : assets.length > 0 ? (
				<div className="flex items-center gap-1">
					<Popover open={open} onOpenChange={setOpen}>
						<PopoverTrigger
							ref={triggerRef}
							aria-label={`${label}: ${name}`}
							title={chosen?.name}
							data-asset-trigger=""
							className="border-border bg-accent focus-visible:border-primary flex h-12 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md border p-1 pr-2.5 text-left text-sm outline-hidden"
						>
							<AssetPicture asset={chosen} kind={kind} className="size-9.5 rounded-sm" />
							<span className={cn("min-w-0 flex-1 truncate", !chosen && "text-muted-foreground")}>{name}</span>
							<ChevronDown className="size-3 shrink-0 opacity-50" />
						</PopoverTrigger>
						{/* Below the field, so the preview beside the panel stays in sight while they are compared. */}
						<PopoverContent side="bottom" align="end" collisionPadding={8} className="w-80 max-w-[calc(100vw-1rem)] p-0" onOpenAutoFocus={focusChosen}>
							<AssetChoices assets={assets} kind={kind} value={value} removal={removal} onChoose={choose} onImport={pickFiles} importing={importing} />
						</PopoverContent>
					</Popover>
					{(value !== "" || placeholder !== undefined) && !problem && (
						<IconTooltip label={texts.off}>
							<Button variant="ghost" size="icon" aria-label={texts.off} onClick={() => choose("")}>
								<HugeiconsIcon icon={Cancel01Icon} />
							</Button>
						</IconTooltip>
					)}
				</div>
			) : (
				!problem && texts.empty && <p className="text-muted-foreground text-xs">{texts.empty}</p>
			)}
			{(!chosen || problem) && <ImportButton texts={texts} importing={importing} main={assets.length === 0} onClick={pickFiles} />}
			<input
				ref={inputRef}
				type="file"
				accept={kind.accept}
				multiple={kind.multiple}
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

function ImportButton({ texts, importing, main, onClick }: { texts: AssetKind["texts"]; importing: boolean; main: boolean; onClick: () => void }) {
	return (
		<Button variant={main ? "default" : "outline"} size="sm" className="w-full" disabled={importing} onClick={onClick} data-asset-import="">
			{importing ? <Spinner /> : <HugeiconsIcon icon={UploadIcon} />}
			{importing ? texts.importing : texts.import}
		</Button>
	);
}

/** The small picture of a file, or an icon in its place. */
export function AssetPicture({ asset, kind, className }: { asset: MediaAsset | undefined; kind: Pick<AssetKind, "pictureOf">; className?: string }): ReactNode {
	const picture = asset && kind.pictureOf(asset);
	return picture ? (
		<img src={picture.src} alt="" loading="lazy" draggable={false} style={picture.style} className={cn("shrink-0", picture.whole ? "object-contain" : "object-cover", className)} />
	) : (
		<span className={cn("bg-muted text-muted-foreground flex shrink-0 items-center justify-center", className)}>
			<HugeiconsIcon icon={Image02Icon} className="size-4" />
		</span>
	);
}

/** The list opens on the file in use, scrolled into sight, and not in the search field (which brings up a phone's keyboard). */
function focusChosen(event: Event): void {
	event.preventDefault();
	(event.currentTarget as HTMLElement | null)?.querySelector<HTMLElement>("[data-asset][tabindex='0']")?.focus();
}

/** Takes one out of the project; not offered for those `inUse`. */
export type AssetRemoval = { inUse: ReadonlySet<string>; label: (name: string) => string; remove: (id: string) => void };

/**
 * The files by picture and name. One click uses one and the list stays, so they can be compared one after another.
 * Arrows move over the pictures; Tab goes from one to its Remove button and on to the import.
 */
export function AssetChoices({ assets, kind, value, removal, onChoose, onImport, importing }: {
	assets: readonly MediaAsset[];
	kind: Pick<AssetKind, "nameOf" | "pictureOf" | "texts">;
	value: string;
	removal?: AssetRemoval;
	onChoose: (id: string) => void;
	onImport: () => void;
	importing: boolean;
}) {
	const { nameOf, texts } = kind;
	const listId = useId();
	const [search, setSearch] = useState("");
	const [current, setCurrent] = useState(value);
	const [focused, setFocused] = useState<{ id: string } | null>(null);
	const listRef = useRef<HTMLUListElement>(null);
	const query = search.trim().toLowerCase();
	const shown = query ? assets.filter(({ name }) => name.toLowerCase().includes(query)) : assets;
	// The one Tab reaches: the last one moved to, else the one in use, else the first.
	const reached = [current, value].find((id) => shown.some((asset) => asset.id === id)) ?? shown[0]?.id;

	useEffect(() => {
		if (focused) [...(listRef.current?.querySelectorAll<HTMLElement>("[data-asset]") ?? [])].find(({ dataset }) => dataset.asset === focused.id)?.focus();
	}, [focused]);
	const moveTo = (id: string) => {
		setCurrent(id);
		setFocused({ id });
	};

	const remove = (id: string) => {
		if (!removal || removal.inUse.has(id)) return;
		const at = shown.findIndex((asset) => asset.id === id);
		const next = shown[at + 1] ?? shown[at - 1];
		removal.remove(id);
		if (next) moveTo(next.id);
	};
	const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
		const steps: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -COLUMNS, ArrowDown: COLUMNS, Home: -index, End: shown.length - 1 - index };
		if (event.key === "Delete" && removal) {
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
		<div className="flex flex-col" data-asset-choices="">
			{assets.length >= SEARCH_FROM && (
				<div className="relative border-b px-3 py-1.5">
					<HugeiconsIcon icon={Search01Icon} className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 opacity-50" />
					<Input
						aria-label={texts.search}
						aria-controls={listId}
						placeholder={texts.search}
						value={search}
						onChange={(event) => setSearch(event.target.value)}
						size="xs"
						className="w-full border-none! bg-transparent pl-5 shadow-none!"
					/>
				</div>
			)}
			{shown.length === 0 && <p role="status" className="text-muted-foreground py-6 text-center text-sm">{texts.none}</p>}
			<ul ref={listRef} id={listId} aria-label={texts.choose} className="grid max-h-80 grid-cols-3 gap-1 overflow-y-auto p-1.5" hidden={shown.length === 0}>
				{shown.map((asset, index) => {
					const isChosen = asset.id === value;
					const name = nameOf(asset);
					const isReached = asset.id === reached;
					return (
						<li key={asset.id} className="group/asset relative min-w-0">
							<button
								type="button"
								aria-pressed={isChosen}
								title={asset.name}
								tabIndex={isReached ? 0 : -1}
								data-asset={asset.id}
								className={cn(
									"hover:bg-popover-hover focus-visible:ring-ring flex w-full cursor-pointer flex-col gap-1 rounded-md p-1 text-left outline-none focus-visible:ring-2",
									isChosen && "bg-popover-hover",
								)}
								onFocus={() => setCurrent(asset.id)}
								onClick={() => onChoose(asset.id)}
								onKeyDown={(event) => onKeyDown(event, index)}
							>
								<AssetPicture asset={asset} kind={kind} className={cn("aspect-square w-full rounded-sm", isChosen && "ring-primary ring-2")} />
								<span className="line-clamp-2 text-[11px] leading-tight break-words">{name}</span>
							</button>
							{/* One a clip or layer uses cannot go: it would be left without it. */}
							{removal && !removal.inUse.has(asset.id) && (
								<Button
									variant="background"
									size="icon"
									tabIndex={isReached ? 0 : -1}
									aria-label={removal.label(name)}
									title={removal.label(name)}
									className="absolute top-1.5 right-1.5 opacity-0 shadow-sm group-focus-within/asset:opacity-100 group-hover/asset:opacity-100 pointer-coarse:opacity-100"
									data-asset-remove={asset.id}
									onClick={() => remove(asset.id)}
								>
									<HugeiconsIcon icon={Delete02Icon} />
								</Button>
							)}
						</li>
					);
				})}
			</ul>
			<div className="border-t p-1.5">
				<ImportButton texts={texts} importing={importing} main={false} onClick={onImport} />
			</div>
		</div>
	);
}
