import {
	pipeline,
	Tensor,
	type AutomaticSpeechRecognitionPipeline,
	type AutomaticSpeechRecognitionOutput,
	type TextStreamer,
} from "@huggingface/transformers";
import type { TranscriptionSegment } from "@/transcription/types";
import {
	DEFAULT_CHUNK_LENGTH_SECONDS,
	DEFAULT_STRIDE_SECONDS,
	DEFAULT_TRANSCRIPTION_SAMPLE_RATE,
} from "@/transcription/audio";
import type { Span } from "@/transcription/heard-spans";
import { likeliestLanguage, loudestWindows } from "@/transcription/detect-language";
import { chunkProgressStreamer, transcriptionChunkCount } from "@/transcription/progress";
import { chanceOf, nobodyToken, segmentsAt, speechSpans } from "@/transcription/speech-map";

export type WorkerMessage =
	| { type: "init"; modelId: string }
	| { type: "transcribe"; audio: Float32Array; language: string; /** The page's language, for speech that could be either. */ own?: string }
	| { type: "cancel" };

export type WorkerResponse =
	| { type: "init-progress"; progress: number }
	| { type: "init-complete" }
	| { type: "init-error"; error: string }
	| { type: "transcribe-progress"; progress: number }
	| {
			type: "transcribe-complete";
			text: string;
			segments: TranscriptionSegment[];
			/** The language heard: the one asked for, or the one found with `auto`. */
			language: string;
	  }
	| { type: "transcribe-error"; error: string }
	| { type: "cancelled" };

let transcriber: AutomaticSpeechRecognitionPipeline | null = null;
let cancelled = false;
let lastReportedProgress = -1;
const fileBytes = new Map<string, { loaded: number; total: number }>();

self.onmessage = async (event: MessageEvent<WorkerMessage>) => {
	const message = event.data;

	switch (message.type) {
		case "init":
			await handleInit({ modelId: message.modelId });
			break;
		case "transcribe":
			await handleTranscribe({
				audio: message.audio,
				language: message.language,
				own: message.own,
			});
			break;
		case "cancel":
			cancelled = true;
			self.postMessage({ type: "cancelled" } satisfies WorkerResponse);
			break;
	}
};

async function handleInit({ modelId }: { modelId: string }) {
	lastReportedProgress = -1;
	fileBytes.clear();

	try {
		transcriber = (await pipeline("automatic-speech-recognition", modelId, {
			dtype: "q4",
			device: "auto",
			progress_callback: (progressInfo: {
				status?: string;
				file?: string;
				loaded?: number;
				total?: number;
			}) => {
				const file = progressInfo.file;
				if (!file) return;

				const loaded = progressInfo.loaded ?? 0;
				const total = progressInfo.total ?? 0;

				if (progressInfo.status === "progress" && total > 0) {
					fileBytes.set(file, { loaded, total });
				} else if (progressInfo.status === "done") {
					const existing = fileBytes.get(file);
					if (existing) {
						fileBytes.set(file, {
							loaded: existing.total,
							total: existing.total,
						});
					}
				}

				// sum all bytes
				let totalLoaded = 0;
				let totalSize = 0;
				for (const { loaded, total } of fileBytes.values()) {
					totalLoaded += loaded;
					totalSize += total;
				}

				if (totalSize === 0) return;

				const overallProgress = (totalLoaded / totalSize) * 100;
				const roundedProgress = Math.floor(overallProgress);

				if (roundedProgress !== lastReportedProgress) {
					lastReportedProgress = roundedProgress;
					self.postMessage({
						type: "init-progress",
						progress: roundedProgress,
					} satisfies WorkerResponse);
				}
			},
		})) as unknown as AutomaticSpeechRecognitionPipeline;

		self.postMessage({ type: "init-complete" } satisfies WorkerResponse);
	} catch (error) {
		self.postMessage({
			type: "init-error",
			error: error instanceof Error ? error.message : "Failed to load model",
		} satisfies WorkerResponse);
	}
}

/** Whisper as the pipeline holds it, asked for one answer instead of a text. */
type AskedModel = {
	(inputs: Record<string, unknown>): Promise<Record<string, Tensor>>;
	generation_config: { lang_to_id?: Record<string, number> | null; decoder_start_token_id: number; no_timestamps_token_id?: number | null };
};

/** The model's first answer to a sound, right after "start of transcript": a number per token. */
async function firstAnswer(heard: AutomaticSpeechRecognitionPipeline, sound: Float32Array): Promise<Float32Array> {
	const model = heard.model as unknown as AskedModel;
	const { input_features } = await heard.processor(sound);
	const outputs = await model({ input_features, decoder_input_ids: new Tensor("int64", [BigInt(model.generation_config.decoder_start_token_id)], [1, 1]) });
	const { logits } = outputs;
	const answer = (logits.data as Float32Array).slice(-logits.dims[2]);
	// With it the model gives what it keeps for a next token, some 100 MB on the graphics card.
	for (const output of Object.values(outputs)) output?.dispose?.();
	return answer;
}

/** How much of the progress is finding where somebody speaks, in percent. */
const LISTENING = 20;
/** It may take this share of the recording's length, or this many seconds for a short one: without a graphics card each question takes a second or more. */
const LISTENING_TIME = { share: 1 / 4, atLeast: 60 };

/** Where somebody speaks; the whole recording if the model cannot say. */
async function speechIn(heard: AutomaticSpeechRecognitionPipeline, audio: Float32Array, onWindow: (share: number) => void): Promise<Span[]> {
	const everything = [{ start: 0, end: audio.length / DEFAULT_TRANSCRIPTION_SAMPLE_RATE }];
	const token = nobodyToken((heard.model as unknown as AskedModel).generation_config.no_timestamps_token_id);
	if (token === null) return everything;
	const until = performance.now() + Math.max(LISTENING_TIME.atLeast, everything[0].end * LISTENING_TIME.share) * 1000;
	try {
		return await speechSpans({
			audio,
			nobody: async (sound) => {
				if (cancelled) throw new Error("Cancelled");
				// Out of time: the rest counts as speech and is all written down.
				if (performance.now() > until) return 0;
				return chanceOf(await firstAnswer(heard, sound), token);
			},
			onWindow,
		});
	} catch (error) {
		if (!cancelled) console.warn("Could not find where somebody speaks", error);
		return everything;
	}
}

/**
 * The language spoken, from the model itself: after "start of transcript", its next token names one. The library
 * takes English when no language is given, which writes down other languages as made-up English.
 */
async function detectLanguage(heard: AutomaticSpeechRecognitionPipeline, parts: readonly Float32Array[], own?: string): Promise<string | null> {
	const { lang_to_id: languages } = (heard.model as unknown as AskedModel).generation_config;
	if (!languages) return null; // A model for English only.
	const logits: Float32Array[] = [];
	for (const window of loudestWindows(parts)) {
		if (cancelled) return null;
		logits.push(await firstAnswer(heard, window));
	}
	return likeliestLanguage({ logits, languages, own });
}

async function handleTranscribe({
	audio,
	language: asked,
	own,
}: {
	audio: Float32Array;
	language: string;
	own?: string;
}) {
	if (!transcriber) {
		self.postMessage({
			type: "transcribe-error",
			error: "Model not initialized",
		} satisfies WorkerResponse);
		return;
	}

	cancelled = false;

	try {
		const heard = transcriber;
		const report = (progress: number) => {
			if (!cancelled) self.postMessage({ type: "transcribe-progress", progress } satisfies WorkerResponse);
		};
		// First where somebody speaks: over music or game sound alone the model makes up sentences.
		const spans = await speechIn(heard, audio, (share) => report(Math.floor(share * LISTENING)));
		if (cancelled) return;
		const parts = spans.map(({ start, end }) => audio.subarray(Math.round(start * DEFAULT_TRANSCRIPTION_SAMPLE_RATE), Math.round(end * DEFAULT_TRANSCRIPTION_SAMPLE_RATE)));
		const language = asked === "auto" ? await (parts.length ? detectLanguage(heard, parts, own) : Promise.resolve(null)).catch((error) => {
			console.warn("Could not find the language spoken", error);
			return null;
		}) ?? own ?? "en" : asked;
		if (cancelled) return;
		// The model hears each part in overlapping windows, one after another: each one heard is a share done.
		const streamer = chunkProgressStreamer({
			total: parts.reduce((total, part) => total + transcriptionChunkCount({
				samples: part.length,
				chunkSeconds: DEFAULT_CHUNK_LENGTH_SECONDS,
				strideSeconds: DEFAULT_STRIDE_SECONDS,
			}), 0),
			onProgress: (progress) => report(LISTENING + Math.floor((progress * (100 - LISTENING)) / 100)),
		});
		const texts: string[] = [];
		const segments: TranscriptionSegment[] = [];
		for (const [i, part] of parts.entries()) {
			const rawResult = await heard(part, {
				chunk_length_s: DEFAULT_CHUNK_LENGTH_SECONDS,
				stride_length_s: DEFAULT_STRIDE_SECONDS,
				language,
				return_timestamps: true,
				// Passed on to each window's generation, which calls only `put` and `end` (when the window is done);
				// the type asks for a whole TextStreamer.
				streamer: streamer as unknown as TextStreamer,
			});
			if (cancelled) return;
			const result: AutomaticSpeechRecognitionOutput = Array.isArray(rawResult) ? rawResult[0] : rawResult;
			texts.push(result.text.trim());
			const found = (result.chunks ?? []).flatMap(({ text, timestamp }) =>
				timestamp && timestamp.length >= 2 ? [{ text, start: timestamp[0] ?? 0, end: timestamp[1] ?? timestamp[0] ?? 0 }] : [],
			);
			segments.push(...segmentsAt(found, spans[i]));
		}

		self.postMessage({
			type: "transcribe-complete",
			text: texts.join(" "),
			segments,
			language,
		} satisfies WorkerResponse);
	} catch (error) {
		if (cancelled) return;
		self.postMessage({
			type: "transcribe-error",
			error: error instanceof Error ? error.message : "Transcription failed",
		} satisfies WorkerResponse);
	}
}
