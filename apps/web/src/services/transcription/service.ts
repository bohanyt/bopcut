import type { createTranslator, StaticMessageKey } from "@/i18n/translate";
import type {
	TranscriptionLanguage,
	TranscriptionResult,
	TranscriptionProgress,
	TranscriptionModelId,
} from "@/transcription/types";
import {
	DEFAULT_TRANSCRIPTION_MODEL,
	TRANSCRIPTION_MODELS,
} from "@/transcription/models";
import type { WorkerMessage, WorkerResponse } from "./worker";

type ProgressCallback = (progress: TranscriptionProgress) => void;

export const TRANSCRIPTION_CANCELLED = "Transcription cancelled";

export const TRANSCRIPTION_PANEL_ERROR_KEYS = new Map<string, StaticMessageKey>([
	["Failed to load model", "captions.modelLoadFailed"],
	["Model not initialized", "captions.modelNotReady"],
	["Transcription failed", "captions.transcriptionFailed"],
	["Worker not initialized", "captions.workerNotReady"],
	["Transcription cancelled", "captions.transcriptionCancelled"],
]);

export function localizeTranscriptionPanelError(
	message: string,
	t: ReturnType<typeof createTranslator>,
): string {
	const key = TRANSCRIPTION_PANEL_ERROR_KEYS.get(message);
	if (key) return t(key);
	const unknownModel = /^Unknown model: (.+)$/.exec(message);
	if (unknownModel) return t("captions.unknownModel", { model: unknownModel[1] });
	return message;
}

class TranscriptionService {
	private worker: Worker | null = null;
	private currentModelId: TranscriptionModelId | null = null;
	private isInitialized = false;
	private isInitializing = false;
	/** Ends each call waiting on the worker, when the worker is ended under it. */
	private stops = new Set<(reason: Error) => void>();

	/** A promise that `terminate` rejects as cancelled, unless it settled first. */
	private untilWorker<T>(executor: (resolve: (value: T) => void, reject: (reason: Error) => void) => void): Promise<T> {
		return new Promise<T>((resolve, reject) => {
			const stop = (reason: Error) => {
				this.stops.delete(stop);
				reject(reason);
			};
			this.stops.add(stop);
			executor((value) => {
				this.stops.delete(stop);
				resolve(value);
			}, stop);
		});
	}

	/**
	 * `signal` ends the worker at once, model load or recognition: the next call loads the model again,
	 * from the browser's cache once it was downloaded.
	 */
	async transcribe({
		audioData,
		language = "auto",
		own,
		modelId = DEFAULT_TRANSCRIPTION_MODEL,
		onProgress,
		signal,
	}: {
		audioData: Float32Array;
		language?: TranscriptionLanguage;
		/** The page's language: `auto` takes it when the speech could be either. */
		own?: string;
		modelId?: TranscriptionModelId;
		onProgress?: ProgressCallback;
		signal?: AbortSignal;
	}): Promise<TranscriptionResult> {
		if (signal?.aborted) throw new Error(TRANSCRIPTION_CANCELLED);
		const stop = () => this.terminate();
		signal?.addEventListener("abort", stop, { once: true });
		try {
			await this.ensureWorker({ modelId, onProgress });
			return await this.recognize({ audioData, language, own, onProgress });
		} finally {
			signal?.removeEventListener("abort", stop);
		}
	}

	private recognize({
		audioData,
		language,
		own,
		onProgress,
	}: {
		audioData: Float32Array;
		language: TranscriptionLanguage;
		own?: string;
		onProgress?: ProgressCallback;
	}): Promise<TranscriptionResult> {
		return this.untilWorker((resolve, reject) => {
			if (!this.worker) {
				reject(new Error("Worker not initialized"));
				return;
			}

			const handleMessage = (event: MessageEvent<WorkerResponse>) => {
				const response = event.data;

				switch (response.type) {
					case "transcribe-progress":
						onProgress?.({
							status: "transcribing",
							progress: response.progress,
							message: "Transcribing audio...",
						});
						break;

					case "transcribe-complete":
						this.worker?.removeEventListener("message", handleMessage);
						resolve({
							text: response.text,
							segments: response.segments,
							language: response.language,
						});
						break;

					case "transcribe-error":
						this.worker?.removeEventListener("message", handleMessage);
						reject(new Error(response.error));
						break;

					case "cancelled":
						this.worker?.removeEventListener("message", handleMessage);
						reject(new Error(TRANSCRIPTION_CANCELLED));
						break;
				}
			};

			this.worker.addEventListener("message", handleMessage);

			// The model is loaded: from here the share heard is reported.
			onProgress?.({ status: "transcribing", progress: 0, message: "Transcribing audio..." });
			this.worker.postMessage({
				type: "transcribe",
				audio: audioData,
				language,
				...(own && { own }),
			} satisfies WorkerMessage);
		});
	}

	/** Stops a running transcription at once: the worker is ended, not asked to drop a result it keeps computing. */
	cancel() {
		this.terminate();
	}

	private async ensureWorker({
		modelId,
		onProgress,
	}: {
		modelId: TranscriptionModelId;
		onProgress?: ProgressCallback;
	}): Promise<void> {
		const needsNewModel = this.currentModelId !== modelId;

		if (this.worker && this.isInitialized && !needsNewModel) {
			return;
		}

		if (this.isInitializing && !needsNewModel) {
			await this.waitForInit();
			return;
		}

		this.terminate();
		this.isInitializing = true;
		this.isInitialized = false;

		const model = TRANSCRIPTION_MODELS.find((m) => m.id === modelId);
		if (!model) {
			throw new Error(`Unknown model: ${modelId}`);
		}

		this.worker = new Worker(new URL("./worker.ts", import.meta.url), {
			type: "module",
		});

		return this.untilWorker<void>((resolve, reject) => {
			if (!this.worker) {
				reject(new Error("Failed to create worker"));
				return;
			}

			const handleMessage = (event: MessageEvent<WorkerResponse>) => {
				const response = event.data;

				switch (response.type) {
					case "init-progress":
						onProgress?.({
							status: "loading-model",
							progress: response.progress,
							message: `Loading ${model.name} model...`,
						});
						break;

					case "init-complete":
						this.worker?.removeEventListener("message", handleMessage);
						this.isInitialized = true;
						this.isInitializing = false;
						this.currentModelId = modelId;
						resolve();
						break;

					case "init-error":
						this.worker?.removeEventListener("message", handleMessage);
						this.isInitializing = false;
						// Its own reason first: ending the worker would report it as cancelled.
						reject(new Error(response.error));
						this.terminate();
						break;
				}
			};

			this.worker.addEventListener("message", handleMessage);

			this.worker.postMessage({
				type: "init",
				modelId: model.huggingFaceId,
			} satisfies WorkerMessage);
		});
	}

	private waitForInit(): Promise<void> {
		return new Promise((resolve) => {
			const checkInit = () => {
				if (this.isInitialized) {
					resolve();
				} else if (!this.isInitializing) {
					resolve();
				} else {
					setTimeout(checkInit, 100);
				}
			};
			checkInit();
		});
	}

	terminate() {
		this.worker?.terminate();
		this.worker = null;
		this.isInitialized = false;
		this.isInitializing = false;
		this.currentModelId = null;
		const stops = [...this.stops];
		this.stops.clear();
		for (const stop of stops) stop(new Error(TRANSCRIPTION_CANCELLED));
	}
}

export const transcriptionService = new TranscriptionService();
