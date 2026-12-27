import { localizeErrorDetail } from "@/i18n/error-details";
import { useI18n } from "@/i18n/provider";
import type { StaticMessageKey } from "@/i18n/translate";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { PanelView } from "@/components/editor/panels/assets/views/base-panel";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { refreshDefaultTextPreset } from "@/text/default-preset";
import type { TextStylePreset } from "@/text/presets";
import { extractTimelineAudio } from "@/media/mediabunny";
import { useEditor } from "@/editor/use-editor";
import { TRANSCRIPTION_DIAGNOSTICS_SCOPE, TRANSCRIPTION_NO_AUDIO, TRANSCRIPTION_SOUND_OFF } from "@/transcription/diagnostics";
import { DEFAULT_TRANSCRIPTION_SAMPLE_RATE } from "@/transcription/audio";
import { isRecognizerLanguage, recognizerLanguages } from "@/transcription/languages";
import type {
	TranscriptionLanguage,
	TranscriptionProgress,
} from "@/transcription/types";
import {
	localizeTranscriptionPanelError,
	transcriptionService,
} from "@/services/transcription/service";
import { decodeAudioToFloat32 } from "@/media/audio";
import { buildCaptionChunks } from "@/transcription/caption";
import { useCaptionChoicesStore, useCaptionSoundsStore, WORDS_PER_CAPTION_CHOICES } from "@/subtitles/caption-choices-store";
import { canChooseSounds, heardSounds, onlyHeardSounds } from "../heard-sounds";
import { fixText, fixWords } from "@/transcription/glossary";
import { encodeWav16, requestTimelineWords, serviceAvailable, wordsToCues } from "@/transcription/service-captions";
import { WORDS_LANGUAGES, wordsLanguageName } from "@/accounts/types";
import { GlossaryField } from "./glossary-field";
import { loadGlossary } from "../load-glossary";
import { CaptionStyleTiles, chosenCaptionPreset } from "./caption-style-tiles";
import { useTextPresets } from "@/text/use-text-presets";
import { highlightCueKeywords } from "../glossary-captions";
import { wordsFromScript } from "@/revoice/script-words";
import { heardScriptTakes, heardWords, markGuessed, storedTimelineWords, storedWordsCover, withoutWords } from "../stored-words";
import { audibleClips } from "@/agent/packed-transcript";
import type { SourceWord } from "@/media/words";
import { captionsAlreadyOnTimeline, insertCaptionChunksAsTextTrack, loadSubtitleFonts } from "@/subtitles/insert";
import { linkCuesToSpeakers, speakerAt } from "@/subtitles/voice-link";
import type { SubtitleCue } from "@/subtitles/types";
import { decodeSubtitleFile } from "@/subtitles/decode";
import { parseSubtitleFile } from "@/subtitles/parse";
import { Spinner } from "@/components/ui/spinner";
import {
	Section,
	SectionContent,
	SectionField,
	SectionFields,
} from "@/components/section";
import { AlertCircleIcon, CloudUploadIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import {
	Tooltip,
	TooltipContent,
	TooltipProvider,
	TooltipTrigger,
} from "@/components/ui/tooltip";
import type { DiagnosticSeverity } from "@/diagnostics/types";

const DIAGNOSTIC_BUTTON_VARIANT: Record<
	DiagnosticSeverity,
	"caution" | "destructive-foreground"
> = {
	caution: "caution",
	error: "destructive-foreground",
};

type ProcessingStep = StaticMessageKey | { modelProgress: number } | { transcribeProgress: number };

// Keep message data so an in-flight operation can render in the current language.
type PanelMessage = string | ((t: ReturnType<typeof useI18n>["t"]) => string);

type ProcessingState =
	| { status: "idle"; error: PanelMessage | null; warnings: PanelMessage[] }
	| { status: "processing"; step: ProcessingStep }
	// The same cues are already on the timeline: ask before stacking a second identical track.
	| { status: "duplicate"; sceneId: string; captions: SubtitleCue[]; warnings: PanelMessage[]; preset: TextStylePreset | null };

type ProcessingAction =
	| { type: "start"; step: ProcessingStep }
	| { type: "update_step"; step: ProcessingStep }
	| { type: "succeed"; warnings: PanelMessage[] }
	| { type: "fail"; error: PanelMessage }
	| { type: "ask"; sceneId: string; captions: SubtitleCue[]; warnings: PanelMessage[]; preset: TextStylePreset | null }
	| { type: "cancel" };

const IDLE_STATE: ProcessingState = {
	status: "idle",
	error: null,
	warnings: [],
};

/* eslint-disable opencut/prefer-object-params -- React reducers must accept (state, action). */
function processingReducer(
	state: ProcessingState,
	action: ProcessingAction,
): ProcessingState {
	switch (action.type) {
		case "start":
			return { status: "processing", step: action.step };
		case "update_step":
			if (state.status !== "processing") return state;
			return { status: "processing", step: action.step };
		case "succeed":
			return { status: "idle", error: null, warnings: action.warnings };
		case "fail":
			return { status: "idle", error: action.error, warnings: [] };
		case "ask":
			return { status: "duplicate", sceneId: action.sceneId, captions: action.captions, warnings: action.warnings, preset: action.preset };
		case "cancel":
			return IDLE_STATE;
	}
}
/* eslint-enable opencut/prefer-object-params */

/**
 * The panel's state, kept outside it: switching tabs unmounts the panel while Generate runs. The run reports
 * here, and the panel shown again shows the run, with its Cancel.
 */
const processingStore = {
	state: IDLE_STATE as ProcessingState,
	listeners: new Set<() => void>(),
	get: () => processingStore.state,
	subscribe: (listener: () => void) => {
		processingStore.listeners.add(listener);
		return () => {
			processingStore.listeners.delete(listener);
		};
	},
	dispatch: (action: ProcessingAction) => {
		processingStore.state = processingReducer(processingStore.state, action);
		for (const listener of processingStore.listeners) listener();
	},
};
/** Stops the Generate that runs: the model in this browser or the request to the service. */
let generateCancel: AbortController | null = null;

/** What Make captions gets the words from, when the recordings have none of their own. */
type Recognizer = "service" | "script" | "browser";
const RECOGNIZER_LABELS = { service: "captions.recognizerService", script: "captions.recognizerScript", browser: "captions.recognizerBrowser" } as const;

/** At most this many clips are named in a note. */
const NAMED_CLIPS = 3;

/** The language chosen in Setup (or the server's), for captions made with the service. */
const ACCOUNTS_LANGUAGE = "accounts";

/** The messages stand below the Make captions button, often past the end of what shows: scrolled to as they appear. */
const showMessage = (message: HTMLElement | null) => message?.scrollIntoView?.({ block: "nearest" });

export function Captions() {
	const { t, locale } = useI18n();
	const [selectedLanguage, setSelectedLanguage] =
		useState<TranscriptionLanguage>("auto");
	// The speech-to-text service of the Setup tab, asked once when the panel opens: with it, captions
	// can be made by the service (its words keep their own times) instead of the model in this browser.
	const [service, setService] = useState(false);
	const [recognizer, setRecognizer] = useState<Recognizer | null>(null);
	const [serviceLanguage, setServiceLanguage] = useState<string>(ACCOUNTS_LANGUAGE);
	useEffect(() => {
		const controller = new AbortController();
		void serviceAvailable(controller.signal).then((available) => { if (!controller.signal.aborted) setService(available); });
		return () => controller.abort();
	}, []);
	const wordsPerCaption = useCaptionChoicesStore((state) => state.wordsPerCaption);
	const setWordsPerCaption = useCaptionChoicesStore((state) => state.setWordsPerCaption);
	// The saved text presets, as the Caption style tiles (#1723).
	const textPresets = useTextPresets();
	// Shown again, the panel starts clean (a message may be about another project), unless a run goes on. Before
	// the first render: cleared after it, the old message would show for a moment and be scrolled to.
	useState(() => {
		if (processingStore.state.status === "idle") processingStore.state = IDLE_STATE;
	});
	const processing = useSyncExternalStore(processingStore.subscribe, processingStore.get, processingStore.get);
	const dispatch = processingStore.dispatch;
	const diagnosticsId = useId();
	const containerRef = useRef<HTMLDivElement>(null);
	const fileInputRef = useRef<HTMLInputElement>(null);
	const editor = useEditor();
	const projectId = useEditor((e) => e.project.getActiveOrNull()?.metadata.id ?? null);
	// Every clip heard has its words stored: the captions come from them, with no listening.
	const activeScene = useEditor((e) => e.scenes.getActiveSceneOrNull());
	const scenes = useEditor((e) => e.scenes.getScenes());
	const mediaAssets = useEditor((e) => e.media.getAssets());
	// Music stays out of what captions listen to, and the person can leave out or tick any sound.
	const soundChoices = useCaptionSoundsStore((state) => state.choices);
	const hear = useCaptionSoundsStore((state) => state.hear);
	const sounds = useMemo(() => (activeScene ? heardSounds(activeScene, scenes, mediaAssets, soundChoices) : []), [activeScene, scenes, mediaAssets, soundChoices]);
	const choosesSounds = useMemo(() => !!activeScene && canChooseSounds(activeScene, scenes, mediaAssets), [activeScene, scenes, mediaAssets]);
	const heardOnly = useMemo(() => activeScene && onlyHeardSounds(activeScene, scenes, sounds), [activeScene, scenes, sounds]);
	const nothingHeard = sounds.length > 0 && !sounds.some(({ heard }) => heard);
	const usesStoredWords = useMemo(() => !!heardOnly && storedWordsCover(heardOnly.root, heardOnly.scenes, mediaAssets), [heardOnly, mediaAssets]);

	// Takes recorded from the Script panel: the script has what they say, so nothing has to listen to them either.
	const hasScriptTakes = useMemo(() => !usesStoredWords && !!heardOnly && heardScriptTakes(heardOnly.root, heardOnly.scenes, mediaAssets).length > 0, [usesStoredWords, heardOnly, mediaAssets]);
	const recognizers: Recognizer[] = [...(service ? ["service" as const] : []), ...(hasScriptTakes ? ["script" as const] : []), "browser"];
	const uses = recognizer && recognizers.includes(recognizer) ? recognizer : recognizers[0];

	const isProcessing = processing.status === "processing";
	// Read as the panel opens: subtitles without a style of their own take it (#6), and the Caption style
	// tiles show it first, so one changed or deleted elsewhere shows as it is (#1167).
	useEffect(() => {
		void refreshDefaultTextPreset();
	}, []);

	const activeDiagnostics = useEditor((e) =>
		e.diagnostics.getActive({ scope: TRANSCRIPTION_DIAGNOSTICS_SCOPE }),
	);

	const handleProgress = (progress: TranscriptionProgress) => {
		if (progress.status === "loading-model") {
			dispatch({
				type: "update_step",
				step: { modelProgress: Math.round(progress.progress) },
			});
		} else if (progress.status === "transcribing") {
			dispatch({ type: "update_step", step: { transcribeProgress: Math.round(progress.progress) } });
		}
	};

	const placeCaptions = ({
		captions,
		warnings,
		preset,
		again = false,
	}: {
		captions: SubtitleCue[];
		warnings: PanelMessage[];
		/** The text preset for cues without a style, with its font loaded (`loadSubtitleFonts`). */
		preset: TextStylePreset | null;
		again?: boolean;
	}) => {
		if (!again && captionsAlreadyOnTimeline({ editor, captions })) {
			dispatch({ type: "ask", sceneId: editor.scenes.getActiveScene().id, captions, warnings, preset });
			return;
		}
		if (insertCaptionChunksAsTextTrack({ editor, captions, preset }) === null) {
			dispatch({ type: "fail", error: (t) => t("captions.noneGenerated") });
			return;
		}
		dispatch({ type: "succeed", warnings });
	};

	const handleImportAgain = () => {
		if (processing.status !== "duplicate") return;
		if (editor.scenes.getActiveSceneOrNull()?.id !== processing.sceneId) {
			dispatch({ type: "fail", error: (t) => t("captions.importTargetChanged") });
			return;
		}
		placeCaptions({ captions: processing.captions, warnings: processing.warnings, preset: processing.preset, again: true });
	};

	const handleGenerateTranscript = async () => {
		const sceneId = editor.scenes.getActiveScene().id;
		const session = editor.project.getSessionSignal();
		const cancel = new AbortController();
		generateCancel = cancel;
		const signal = AbortSignal.any([session, cancel.signal]);
		// Cancel already brought the panel back to the start (see cancelGenerate): what still finishes is dropped.
		const cancelled = () => cancel.signal.aborted && !session.aborted;
		const listened = editor.scenes.getActiveScene(), allMedia = editor.media.getAssets(), allScenes = editor.scenes.getScenes();
		const { root: scene, scenes: heardScenes } = onlyHeardSounds(listened, allScenes, heardSounds(listened, allScenes, allMedia, useCaptionSoundsStore.getState().choices));
		const heard = { tracks: scene.tracks, mediaAssets: allMedia, scenes: heardScenes };
		// The timeline's sound as samples for listening; null once cancelled.
		const heardSamples = async (): Promise<Float32Array | null> => {
			const audioBlob = await extractTimelineAudio({ ...heard, totalDuration: editor.timeline.getTotalDuration() });
			if (cancelled()) return null;
			dispatch({ type: "update_step", step: "captions.preparingAudio" });
			const { samples } = await decodeAudioToFloat32({ audioBlob, sampleRate: DEFAULT_TRANSCRIPTION_SAMPLE_RATE });
			return cancelled() ? null : samples;
		};
		// The words the clips heard already have, when each has them: nothing to listen to.
		let stored: SourceWord[] | null = null;
		try {
			stored = storedTimelineWords(scene, heard.scenes, heard.mediaAssets);
		} catch (error) {
			// Words that cannot be read are not a reason to stop: the sound is listened to instead.
			console.warn("Stored words could not be used for captions", error);
		}
		dispatch({ type: "start", step: stored ? "captions.generating" : "captions.extractingAudio" });
		// The glossary, read while the audio is prepared: a misheard name is written as it says, and its keywords are highlighted.
		const glossaryRead = loadGlossary(projectId);
		try {
			let captionChunks: SubtitleCue[];
			const warnings: PanelMessage[] = [];
			if (!stored && uses === "script" && projectId) {
				dispatch({ type: "update_step", step: "captions.generating" });
				const takes = heardScriptTakes(scene, heard.scenes, heard.mediaAssets);
				const said = await wordsFromScript({ projectId, assets: takes, mustRead: true }).catch((error: unknown) => {
					console.warn("The script could not be read for captions", error);
					return null;
				});
				if (cancelled()) return;
				if (!said) {
					dispatch({ type: "fail", error: (t) => t("captions.scriptNotRead") });
					return;
				}
				const clips = audibleClips(scene, heard.scenes, heard.mediaAssets.map((asset) => (said.has(asset.id) ? { ...asset, words: said.get(asset.id) } : asset)));
				const words = heardWords(clips, true);
				if (!words || !said.size) {
					dispatch({ type: "fail", error: (t) => t("captions.noScriptWords") });
					return;
				}
				const left = takes.length - said.size;
				if (left) warnings.push((t) => t("captions.scriptLeftOut", { count: left }));
				const takeIds = new Set(takes.map(({ id }) => id));
				const others = [...new Set(withoutWords(clips).filter((clip) => !("mediaId" in clip) || !takeIds.has(clip.mediaId)).map(({ name }) => name))];
				if (others.length) warnings.push((t) => t("captions.clipsLeftOut", { names: others.length > NAMED_CLIPS ? `${others.slice(0, NAMED_CLIPS).join(", ")}, …` : others.join(", ") }));
				const { fixes } = await glossaryRead;
				captionChunks = markGuessed(wordsToCues(fixes.length ? fixWords(words, fixes).words : words, { wordsPerCue: useCaptionChoicesStore.getState().wordsPerCaption }), words, new Set(said.keys()));
			} else if (stored) {
				const { fixes } = await glossaryRead;
				if (cancelled()) return;
				captionChunks = wordsToCues(fixes.length ? fixWords(stored, fixes).words : stored, { wordsPerCue: useCaptionChoicesStore.getState().wordsPerCaption });
			} else if (uses === "service" && projectId) {
				const samples = await heardSamples();
				if (!samples) return;
				// The server applies the glossary and leaves out words made up on silence.
				dispatch({ type: "update_step", step: "captions.serviceListening" });
				const words = await requestTimelineWords({
					projectId,
					audio: encodeWav16(samples, DEFAULT_TRANSCRIPTION_SAMPLE_RATE),
					language: serviceLanguage === ACCOUNTS_LANGUAGE ? undefined : serviceLanguage,
					signal,
				});
				if (cancelled()) return;
				if (session.aborted || editor.scenes.getActiveSceneOrNull()?.id !== sceneId) {
					dispatch({ type: "fail", error: (t) => t("captions.importTargetChanged") });
					return;
				}
				dispatch({ type: "update_step", step: "captions.generating" });
				captionChunks = wordsToCues(words, { wordsPerCue: useCaptionChoicesStore.getState().wordsPerCaption });
			} else {
				const samples = await heardSamples();
				if (!samples) return;
				const result = await transcriptionService.transcribe({
					audioData: samples,
					language: selectedLanguage === "auto" ? undefined : selectedLanguage,
					own: locale,
					onProgress: handleProgress,
					signal,
				});
				if (cancelled()) return;

				if (session.aborted || editor.scenes.getActiveSceneOrNull()?.id !== sceneId) {
					dispatch({ type: "fail", error: (t) => t("captions.importTargetChanged") });
					return;
				}
				dispatch({ type: "update_step", step: "captions.generating" });
				const { fixes } = await glossaryRead;
				const segments = fixes.length ? result.segments.map((segment) => ({ ...segment, text: fixText(segment.text, fixes) })) : result.segments;
				captionChunks = buildCaptionChunks({ segments, wordsPerChunk: useCaptionChoicesStore.getState().wordsPerCaption });
			}
			// Each caption follows the clip that speaks it, if the timeline is still the one that was heard.
			if (editor.scenes.getActiveScene().tracks === listened.tracks) captionChunks = linkCuesToSpeakers(captionChunks, speakerAt(heard));
			// Then the emphasis words: the even word times they give a caption must not split it between speakers.
			captionChunks = highlightCueKeywords({ cues: captionChunks, keywords: (await glossaryRead).keywords });
			// The chosen caption style's font (else the default text preset's): the captions are placed by measuring their lines in it.
			const preset = await loadSubtitleFonts(captionChunks, await chosenCaptionPreset(textPresets));
			if (cancelled()) return;
			if (session.aborted || editor.scenes.getActiveSceneOrNull()?.id !== sceneId) {
				dispatch({ type: "fail", error: (t) => t("captions.importTargetChanged") });
				return;
			}
			if (!captionChunks.length) {
				dispatch({ type: "fail", error: (t) => t("captions.noneGenerated") });
				return;
			}
			placeCaptions({ captions: captionChunks, warnings, preset });
		} catch (error) {
			if (cancelled()) return;
			if (session.aborted) {
				dispatch({ type: "fail", error: (t) => t("captions.importTargetChanged") });
				return;
			}
			console.error("Transcription failed:", error);
			dispatch({
				type: "fail",
				error:
					error instanceof Error
						? error.message
						: (t) => t("captions.unexpectedError"),
			});
		} finally {
			if (generateCancel === cancel) generateCancel = null;
		}
	};

	// At once, also while the timeline's sound is still read (that cannot be stopped): the rest is dropped.
	const cancelGenerate = () => {
		if (!generateCancel) return;
		generateCancel.abort();
		generateCancel = null;
		dispatch({ type: "cancel" });
	};

	const handleImportClick = () => {
		fileInputRef.current?.click();
	};

	const handleImportFile = async ({ file }: { file: File }) => {
		const sceneId = editor.scenes.getActiveScene().id;
		const session = editor.project.getSessionSignal();
		dispatch({ type: "start", step: "captions.readingFile" });
		// Its keywords are highlighted in the imported subtitles too.
		const glossaryRead = loadGlossary(projectId);
		try {
			const input = decodeSubtitleFile(new Uint8Array(await file.arrayBuffer()));
			if (session.aborted || editor.scenes.getActiveSceneOrNull()?.id !== sceneId) {
				dispatch({ type: "fail", error: (t) => t("captions.importTargetChanged") });
				return;
			}
			const result = parseSubtitleFile({
				fileName: file.name,
				input,
			});

			if (result.captions.length === 0) {
				dispatch({
					type: "fail",
					error: (t) => t("captions.noValidCues"),
				});
				return;
			}

			dispatch({ type: "update_step", step: "captions.importing" });
			const captions = highlightCueKeywords({ cues: result.captions, keywords: (await glossaryRead).keywords });
			const preset = await loadSubtitleFonts(captions, await chosenCaptionPreset(textPresets));
			if (session.aborted || editor.scenes.getActiveSceneOrNull()?.id !== sceneId) {
				dispatch({ type: "fail", error: (t) => t("captions.importTargetChanged") });
				return;
			}

			const nextWarnings: PanelMessage[] = [...result.warnings];
			if (result.skippedCueCount > 0) {
				nextWarnings.unshift(
					(t) => t("captions.importWarning", { count: result.captions.length, skipped: result.skippedCueCount }),
				);
			}

			placeCaptions({ captions, warnings: nextWarnings, preset });
		} catch (error) {
			console.error("Subtitle import failed:", error);
			dispatch({
				type: "fail",
				error:
					error instanceof Error
						? error.message
						: (t) => t("captions.unexpectedError"),
			});
		}
	};

	const handleFileChange = async ({
		event,
	}: {
		event: React.ChangeEvent<HTMLInputElement>;
	}) => {
		const file = event.target.files?.[0];
		if (event.target) {
			event.target.value = "";
		}
		if (!file) return;

		await handleImportFile({ file });
	};

	const handleLanguageChange = ({ value }: { value: string }) => {
		if (value === "auto") {
			setSelectedLanguage("auto");
			return;
		}

		if (isRecognizerLanguage(value)) setSelectedLanguage(value);
	};

	const error = processing.status === "idle" ? processing.error : null;
	const warnings = processing.status === "idle" ? processing.warnings : [];
	const diagnosticMessage = (diagnostic: { id: string; message: string }) =>
		diagnostic.id === TRANSCRIPTION_NO_AUDIO ? t("captions.noAudio")
		: diagnostic.id === TRANSCRIPTION_SOUND_OFF ? t("captions.soundOff")
		: diagnostic.message;
	const diagnosticMessages = activeDiagnostics.map(diagnosticMessage);
	const processingLabel = processing.status !== "processing" ? ""
		: typeof processing.step === "string" ? t(processing.step)
		: "transcribeProgress" in processing.step ? t("captions.transcribingProgress", { progress: processing.step.transcribeProgress })
		: t("captions.loadingModel", { progress: processing.step.modelProgress });
	const localizeMessage = (message: PanelMessage) => {
		if (typeof message !== "string") return message(t);
		const localized = localizeTranscriptionPanelError(message, t);
		return localized === message ? localizeErrorDetail(message, t) : localized;
	};

	return (
		<PanelView
			title={t("assets.captions")}
			contentClassName="px-0 flex flex-col h-full"
			actions={
				<TooltipProvider>
					<div className="flex items-center gap-1.5">
						{!isProcessing &&
							activeDiagnostics.map((diagnostic) => {
								const message = diagnosticMessage(diagnostic);
								return (
									<Tooltip key={diagnostic.id}>
										<TooltipTrigger asChild>
											<Button
												variant={DIAGNOSTIC_BUTTON_VARIANT[diagnostic.severity]}
												size="icon"
												aria-label={message}
											>
												<HugeiconsIcon icon={AlertCircleIcon} size={16} />
											</Button>
										</TooltipTrigger>
										<TooltipContent>{message}</TooltipContent>
									</Tooltip>
								);
							})}
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={handleImportClick}
							disabled={isProcessing}
							className="items-center justify-center gap-1.5"
						>
							<HugeiconsIcon icon={CloudUploadIcon} />
							{t("assets.import")}
						</Button>
					</div>
				</TooltipProvider>
			}
			ref={containerRef}
		>
			<input
				ref={fileInputRef}
				type="file"
				accept=".srt,.ass,.vtt"
				className="hidden"
				tabIndex={-1}
				aria-label={t("captions.subtitleFile")}
				onChange={(event) => void handleFileChange({ event })}
			/>
			<Section
				showTopBorder={false}
				showBottomBorder={false}
				className="flex-1"
			>
				<SectionContent className="flex flex-col gap-4 h-full pt-1">
					<SectionFields>
						{recognizers.length > 1 && (
							<SectionField label={t("captions.recognizer")}>
								<Select value={uses} onValueChange={(value) => setRecognizer(recognizers.find((each) => each === value) ?? null)}>
									<SelectTrigger aria-label={t("captions.recognizer")}>
										<SelectValue />
									</SelectTrigger>
									<SelectContent>
										{recognizers.map((each) => (
											<SelectItem key={each} value={each}>{t(RECOGNIZER_LABELS[each])}</SelectItem>
										))}
									</SelectContent>
								</Select>
							</SectionField>
						)}
						{uses === "script" ? null : uses === "service" ? (
							<SectionField label={t("captions.language")}>
								<Select value={serviceLanguage} onValueChange={setServiceLanguage}>
									<SelectTrigger aria-label={t("captions.language")}>
										<SelectValue />
									</SelectTrigger>
									<SelectContent>
										<SelectItem value={ACCOUNTS_LANGUAGE}>{t("captions.languageAccounts")}</SelectItem>
										{WORDS_LANGUAGES.map((code) => (
											<SelectItem key={code} value={code}>{wordsLanguageName(code, locale)}</SelectItem>
										))}
									</SelectContent>
								</Select>
							</SectionField>
						) : (
						<SectionField label={t("captions.language")}>
							<Select
								value={selectedLanguage}
								onValueChange={(value) => handleLanguageChange({ value })}
							>
								<SelectTrigger aria-label={t("captions.language")}>
									<SelectValue placeholder={t("captions.selectLanguage")} />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="auto">{t("captions.autoDetect")}</SelectItem>
									{recognizerLanguages(locale).map(({ code, name }) => (
										<SelectItem key={code} value={code}>{name}</SelectItem>
									))}
								</SelectContent>
							</Select>
						</SectionField>
						)}
						<SectionField label={t("captions.wordsPerCaption")}>
							<Select value={String(wordsPerCaption)} onValueChange={(value) => setWordsPerCaption(Number(value))}>
								<SelectTrigger aria-label={t("captions.wordsPerCaption")}>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									{WORDS_PER_CAPTION_CHOICES.map((count) => (
										<SelectItem key={count} value={String(count)}>{count}</SelectItem>
									))}
								</SelectContent>
							</Select>
						</SectionField>
						{choosesSounds && (
							<SectionField label={t("captions.listenTo")}>
								<ul aria-label={t("captions.listenTo")} className="flex max-h-32 flex-col gap-2 overflow-y-auto">
									{sounds.map(({ id, name, heard }) => (
										<li key={id}>
											<label className="flex min-w-0 items-center gap-2 text-sm">
												<Checkbox checked={heard} disabled={isProcessing} onCheckedChange={(checked) => hear(id, checked === true)} />
												<span className="truncate" title={name}>{name}</span>
											</label>
										</li>
									))}
								</ul>
							</SectionField>
						)}
						<CaptionStyleTiles presets={textPresets} />
					</SectionFields>
					{projectId && <GlossaryField key={projectId} projectId={projectId} />}

					<Button
						type="button"
						className="mt-auto w-full"
						onClick={handleGenerateTranscript}
						disabled={isProcessing || nothingHeard || activeDiagnostics.length > 0}
						aria-describedby={!isProcessing && activeDiagnostics.length > 0 ? diagnosticsId : undefined}
					>
						{isProcessing && <Spinner className="mr-1" />}
						{!isProcessing ? t("captions.make") : processingLabel}
					</Button>
					{!isProcessing && (usesStoredWords || uses === "script") && <p className="text-muted-foreground text-xs">{t(usesStoredWords ? "captions.usesStoredWords" : "captions.usesScript")}</p>}
					{isProcessing && generateCancel && (
						<Button type="button" variant="outline" className="w-full" onClick={cancelGenerate}>
							{t("common.cancel")}
						</Button>
					)}
					{/* Why Generate is unavailable, and each step while it runs, for screen readers. */}
					<p id={diagnosticsId} className="sr-only">{diagnosticMessages.join(" ")}</p>
					<p role="status" className="sr-only">{isProcessing ? processingLabel : ""}</p>
					{error && (
						<div ref={showMessage} role="alert" className="bg-destructive/10 border-destructive/20 rounded-md border p-3">
							<p className="text-destructive text-sm">{localizeMessage(error)}</p>
						</div>
					)}
					{processing.status === "duplicate" && (
						<div ref={showMessage} role="alert" className="rounded-md border border-amber-500/20 bg-amber-500/10 p-3">
							<p className="text-sm text-amber-800 dark:text-amber-400">{t("captions.alreadyOnTimeline")}</p>
							<div className="mt-2 flex gap-2">
								<Button type="button" size="sm" onClick={handleImportAgain}>
									{t("captions.importAgain")}
								</Button>
								<Button type="button" size="sm" variant="outline" onClick={() => dispatch({ type: "cancel" })}>
									{t("common.cancel")}
								</Button>
							</div>
						</div>
					)}
					{warnings.length > 0 && (
						<div ref={showMessage} role="status" className="rounded-md border border-amber-500/20 bg-amber-500/10 p-3">
							<ul className="space-y-1 text-sm text-amber-800 dark:text-amber-400">
								{warnings.map(localizeMessage).map((warning) => (
									<li key={warning}>{warning}</li>
								))}
							</ul>
						</div>
					)}
				</SectionContent>
			</Section>
		</PanelView>
	);
}
