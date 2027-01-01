"use client";

import { localizeErrorDetail } from "@/i18n/error-details";

import { useI18n } from "@/i18n/provider";
import { useEffect, useId, useRef, useState } from "react";
import { useEditor } from "@/editor/use-editor";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Section, SectionContent, SectionHeader, SectionTitle } from "@/components/section";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";
import { Sparkles, Star } from "lucide-react";
import { HugeiconsIcon } from "@hugeicons/react";
import { Delete02Icon } from "@hugeicons/core-free-icons";
import type { TextElement } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";
import { distributeWordTimings } from "../caption";
import {
	replaceTextPreset,
	createTextPreset,
	deleteTextPreset,
	is3dPreset,
	type ListedTextPreset,
	loadTextPresets,
	saveTextPreset,
	type TextStylePreset,
} from "../presets";
import {
	loadDefaultTextPreset,
	noteSavedTextPreset,
	setDefaultTextPreset,
	useDefaultTextPresetName,
} from "../default-preset";
import { Solid3dBadge } from "@/text3d/components/solid-3d-badge";
import { isLockedElement } from "@/timeline/lock";
import { toastLockedClips } from "@/timeline/locked-toast";
import { subtitleWrapWidth } from "@/subtitles/build-subtitle-text-element";
import { textWidthShare } from "@/text/frame-room";

/** Emphasis buttons shown before "Show all": about a minute of speech. */
export const EMPHASIS_WORDS_SHOWN = 150;

export function CaptionProperties({
	element,
	trackId,
	presetsOnly = false,
	part,
}: {
	element: TextElement;
	trackId: string;
	presetsOnly?: boolean;
	/**
	 * In the Text tab: "presets" (saved styles as one-tap chips, right under the text) or "words" (timed
	 * words, under the presets). Without it, presets and words together, as for several selected clips.
	 */
	part?: "words" | "presets";
}) {
	const { t } = useI18n();
	const editor = useEditor();
	const timingsId = useId();
	const takenId = useId();
	const [presets, setPresets] = useState<ListedTextPreset[]>([]);
	// A failed read is not "no saved styles yet".
	const [presetsFailed, setPresetsFailed] = useState(false);
	const [name, setName] = useState("");
	const [chosen, setChosen] = useState("");
	const [busy, setBusy] = useState(false);
	const [allWords, setAllWords] = useState(false);
	const defaultId = useId();
	const defaultName = useDefaultTextPresetName();
	const [settingDefault, setSettingDefault] = useState(false);
	const report = (error: unknown) =>
		toast.error(localizeErrorDetail(error instanceof Error ? error.message : String(error), t));
	useEffect(() => {
		loadTextPresets()
			.then(setPresets)
			.catch((error) => {
				setPresetsFailed(true);
				report(error);
			});
		void loadDefaultTextPreset();
	}, []);
	/** The preset new text and subtitles take (#6), or none. */
	const changeDefault = async (next: string | null) => {
		setSettingDefault(true);
		try {
			await setDefaultTextPreset(next);
		} catch (error) {
			toast.error(t("text.defaultPresetFailed"), {
				description: localizeErrorDetail(error instanceof Error ? error.message : String(error), t),
			});
		} finally {
			setSettingDefault(false);
		}
	};
	const patch = (patch: Partial<TextElement>) =>
		editor.timeline.updateElements({
			updates: [{ trackId, elementId: element.id, patch }],
		});
	// The workspace keeps one preset per name: saving under a taken name replaces that preset.
	const replaced = presets.find((preset) => preset.name === name.trim());
	const save = async () => {
		setBusy(true);
		try {
			const preset = createTextPreset(
				name,
				element,
				Math.max(
					0,
					Math.min(
						element.duration,
						editor.playback.getCurrentTime() - element.startTime,
					),
				),
			);
			await saveTextPreset(preset);
			noteSavedTextPreset(preset);
			setPresets(await loadTextPresets());
			setChosen(preset.name);
			if (replaced) {
				// Preset files are outside the editor's history: Undo writes the replaced one back.
				toast.success(t("text.presetReplaced", { name: preset.name }), {
					action: {
						label: t("shortcuts.action.undo"),
						onClick: () => {
							saveTextPreset(replaced)
								.then(() => noteSavedTextPreset(replaced))
								.then(loadTextPresets)
								.then(setPresets)
								.catch(report);
						},
					},
				});
			} else {
				toast.success(t(preset.animation ? "text.styleSavedAnimated" : "text.styleSaved"));
			}
		} catch (error) {
			report(error);
		} finally {
			setBusy(false);
		}
	};
	const chips = useRef<HTMLDivElement>(null);
	/**
	 * Deletes a workspace preset (a pack's has no Delete). Preset files are outside the editor's history:
	 * Undo writes it back. Deleting the default also sets no default, so new text is plain until Undo sets
	 * it again. One save or delete at a time (busy).
	 */
	const remove = async (preset: TextStylePreset) => {
		const wasDefault = preset.name === defaultName;
		setBusy(true);
		try {
			await deleteTextPreset(preset.name);
		} catch (error) {
			report(error);
			setBusy(false);
			return;
		}
		setPresets((list) => list.filter(({ name }) => name !== preset.name));
		setChosen((current) => (current === preset.name ? "" : current));
		// Its chip is gone: focus stays in the presets instead of falling to the page.
		chips.current?.focus();
		if (wasDefault) await setDefaultTextPreset(null).catch(report);
		toast.success(t("text.presetDeleted", { name: preset.name }), {
			...(wasDefault ? { description: t("text.presetDeletedDefault") } : {}),
			action: {
				label: t("shortcuts.action.undo"),
				onClick: () => {
					saveTextPreset(preset)
						.then(() => (wasDefault ? setDefaultTextPreset(preset.name) : undefined))
						.then(loadTextPresets)
						.then(setPresets)
						.catch(report);
				},
			},
		});
		// Read again: a pack's preset of the same name shows once the workspace copy is gone.
		try {
			setPresets(await loadTextPresets());
		} catch (error) {
			report(error);
		} finally {
			setBusy(false);
		}
	};
	// The chip marked as just applied belongs to the clip it was applied to.
	useEffect(() => setChosen(""), [element.id]);
	/** Puts `preset`'s style on the selected text clips (this one when none is selected). */
	const apply = (preset: TextStylePreset) => {
		const selected = editor.selection.getSelectedElements();
		const refs = selected.length
			? selected
			: [{ trackId, elementId: element.id }];
		const tracks = editor.scenes.getActiveScene().tracks;
		let locked = 0;
		const updates = refs.flatMap((ref) => {
			const track = [tracks.main, ...tracks.overlay, ...tracks.audio].find(
				(track) => track.id === ref.trackId,
			);
			const target = track?.elements.find(
				(target) => target.id === ref.elementId,
			);
			if (target?.type !== "text") return [];
			// A locked clip keeps its style.
			if (isLockedElement(track, target)) {
				locked++;
				return [];
			}
			const patch = replaceTextPreset(target, preset);
			// Subtitles keep wrapping: a preset from a title (width 0) would put long cues on one line.
			if ((target as { caption?: unknown }).caption !== undefined) {
				patch.params = { ...patch.params, "caption.maxWidth": subtitleWrapWidth({
					presetWidth: Number(patch.params["caption.maxWidth"]),
					canvas: editor.project.getCanvasSize(),
					ownWidth: Number(target.params["caption.maxWidth"]),
				}) };
			}
			return [{ ...ref, patch }];
		});
		if (locked) toastLockedClips(locked);
		if (!updates.length) return;
		setChosen(preset.name);
		editor.timeline.updateElements({ updates });
		toast.success(t("text.styleApplied", { count: updates.length }));
	};
	const presetForm = (
		<>
			{/* One tap puts a saved style on the selected text; the one just applied is marked. */}
			{presets.length === 0 ? (
				<p className="text-muted-foreground text-xs">{t(presetsFailed ? "text.presetsFailed" : "text.noPresets")}</p>
			) : (
				// Room above the chips for the Delete marks on their corners.
				<div ref={chips} tabIndex={-1} className="flex flex-wrap gap-1.5 pt-1 outline-none pointer-coarse:gap-2.5" role="group" aria-label={t("text.preset")}>
					{presets.map((preset) => (
						// The Delete mark sits on the chip's corner, shown on hover or focus, as on the graph editor's
						// saved curves. On touch it is always there, as a quiet part of the chip after its name.
						<span key={preset.name} className="group/preset relative inline-flex max-w-full">
							<Button
								size="sm"
								variant={preset.name === chosen ? "secondary" : "outline"}
								title={t(preset.animation ? "text.applyPresetAnimated" : "text.applyPreset", { name: preset.name })}
								data-preset-chip={preset.name}
								data-applied={preset.name === chosen || undefined}
								className={preset.pack ? "max-w-full" : "max-w-full pointer-coarse:pr-9"}
								onClick={() => apply(preset)}
							>
								{preset.name === defaultName && <Star className="size-3 fill-current" aria-hidden />}
								<span className="truncate">{preset.name}</span>
								{is3dPreset(preset) && <Solid3dBadge />}
								{preset.animation && <Sparkles className="size-3 shrink-0" aria-hidden />}
								{preset.name === defaultName && <span className="sr-only">{` ${t("text.defaultMark")}`}</span>}
								{preset.animation && <span className="sr-only">{` ${t("text.withAnimation")}`}</span>}
							</Button>
							{!preset.pack && (
								<Button
									type="button"
									variant="destructive"
									size="icon"
									aria-label={t("text.deletePreset", { name: preset.name })}
									title={t("text.deletePreset", { name: preset.name })}
									data-delete-preset={preset.name}
									disabled={busy}
									className="absolute -top-1 -right-1 hidden size-5 rounded-full [&_svg]:size-3 group-hover/preset:flex group-focus-within/preset:flex pointer-coarse:top-0 pointer-coarse:right-0 pointer-coarse:flex pointer-coarse:bg-transparent pointer-coarse:text-muted-foreground"
									onClick={() => void remove(preset)}
								>
									<HugeiconsIcon icon={Delete02Icon} />
								</Button>
							)}
						</span>
					))}
				</div>
			)}
			{/* Its own choice: making a style the default does not restyle the selected text. */}
			{(presets.length > 0 || defaultName) && (
				<div className="flex flex-wrap items-center justify-between gap-2 text-sm">
					<label htmlFor={defaultId}>{t("text.defaultPreset")}</label>
					<select
						id={defaultId}
						data-default-preset
						className="bg-background h-7 pointer-coarse:h-9 min-w-40 max-w-full rounded border px-2 text-sm"
						value={defaultName ?? ""}
						disabled={settingDefault}
						onChange={(event) => void changeDefault(event.target.value || null)}
					>
						<option value="">{t("text.noDefaultPreset")}</option>
						{presets.map((preset) => (
							<option key={preset.name} value={preset.name}>{preset.name}</option>
						))}
						{/* A default whose file is gone still shows as what it is. */}
						{defaultName && !presets.some((preset) => preset.name === defaultName) && <option value={defaultName}>{defaultName}</option>}
					</select>
				</div>
			)}
			{/* A form: Enter in the name field saves too. */}
			<form
				className="flex gap-2"
				onSubmit={(event) => {
					event.preventDefault();
					if (!busy && name.trim()) void save();
				}}
			>
				<Input
					aria-label={t("text.presetName")}
					aria-describedby={replaced ? takenId : undefined}
					value={name}
					onChange={(event) => setName(event.target.value)}
					placeholder={t("text.presetName")}
				/>
				<Button type="submit" size="sm" disabled={busy || !name.trim()}>
					{replaced ? t("text.replacePreset") : t("common.save")}
				</Button>
			</form>
			<p id={takenId} role="status" className="text-muted-foreground text-xs empty:hidden">
				{replaced ? t("text.presetNameTaken", { name: replaced.name }) : null}
			</p>
		</>
	);
	const words = (element.caption ? (
					<>
						<p className="text-muted-foreground text-xs">
							{t("text.timingHint", { timings: element.caption.approximate
								? t("text.approximateTimings")
								: t("text.timedWords") })}
						</p>
						<div className="flex flex-wrap gap-1" role="group" aria-label={t("text.emphasisWords")}>
							{/* A long transcript shows its first words until asked: one button per word, hundreds of them, is slow to mount and to scroll past. */}
							{(allWords ? element.caption.words : element.caption.words.slice(0, EMPHASIS_WORDS_SHOWN)).map((word, index) => (
								<Button
									key={index}
									size="sm"
									variant={word.highlight ? "secondary" : "ghost"}
									aria-pressed={!!word.highlight}
									title={t("text.toggleEmphasis", { start: word.start.toFixed(2), end: word.end.toFixed(2) })}
									onClick={() =>
										patch({
											caption: {
												...element.caption!,
												words: element.caption!.words.map((entry, i) =>
													i === index
														? { ...entry, highlight: !entry.highlight }
														: entry,
												),
											},
										})
									}
								>
									{word.text}
									<span className="sr-only">{`, ${t("text.wordTiming", { start: word.start.toFixed(2), end: word.end.toFixed(2) })}`}</span>
								</Button>
							))}
							{!allWords && element.caption.words.length > EMPHASIS_WORDS_SHOWN && (
								<Button size="sm" variant="outline" onClick={() => setAllWords(true)}>
									{t("text.showAllWords", { count: element.caption.words.length })}
								</Button>
							)}
						</div>
					</>
				) : (
					<div className="flex items-center justify-between text-sm">
						<label htmlFor={timingsId}>{t("text.captionTimings")}</label>
						<Switch
							id={timingsId}
							checked={false}
							onCheckedChange={() =>
								patch({
									caption: distributeWordTimings(
										String(element.params.content ?? ""),
										element.duration / TICKS_PER_SECOND,
										element.trimStart / TICKS_PER_SECOND,
									),
									params: {
										...element.params,
										"caption.maxWidth":
											editor.project.getCanvasSize().width *
											textWidthShare(editor.project.getCanvasSize()),
									},
								})
							}
						/>
					</div>
				));
	if (part === "presets") {
		return (
			<Section sectionKey={`${element.id}:text-presets`} collapsible className="border-b">
				<SectionHeader>
					<SectionTitle>{t("text.presets")}</SectionTitle>
				</SectionHeader>
				<SectionContent>
					<div className="space-y-3">{presetForm}</div>
				</SectionContent>
			</Section>
		);
	}
	if (part === "words") return <div className="space-y-3 border-b p-4">{words}</div>;
	return (
		<div className="space-y-3 border-b p-4">
			<div className="text-sm font-medium">{t("text.presets")}</div>
			{presetForm}
			{!presetsOnly && words}
		</div>
	);
}
