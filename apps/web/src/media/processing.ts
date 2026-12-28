import { localizeErrorDetail } from "@/i18n/error-details";
import { getBrowserTranslator } from "@/i18n/browser";
import { toast } from "sonner";
import { GIF_SOURCE_FPS_HEADER, GIF_VARIABLE_DELAY_HEADER, VIDEO_TARGET_HEADER, getMediaTypeFromFile, hasGenericMediaMimeType, isBuildingFile, isDrawnFile, isLottieFile, isModelFile } from "@/media/media-utils";
import { CONVERT_ID_HEADER, type ConvertProgress } from "@/media/convert-progress";
import { formatStorageBytes } from "@/services/storage/quota";
import { storageService } from "@/services/storage/service";
import type { MediaAsset } from "@/media/types";
import { type VideoFileData, audioFileProblem, readAudioDuration, readVideoFile } from "./mediabunny";
import { readCubeFile } from "@/effects/lut/cube";
import { lutThumbnail } from "@/effects/lut/thumbnail";
import { beginPageWork } from "@/core/page-work";
import { NO_VIDEO_TRACK, UndecodableVideo, type UndecodableVideoDetails } from "./video-probe";
import { openAudioInput } from "./audio-window";
import { renderThumbnailDataUrl, thumbnailSize } from "./thumbnail";
import { waitWithAbort } from "@/utils/abort";
import { timeLeftMessage } from "@/utils/time-left";
import { releaseMediaAssetUrls } from "./url-release";
import { type FileParts, sniffUnreadableFormat, unreadableFormatReason } from "./file-format";
import { isRemoteMediaFile, type MediaFile, mediaFileUrl, readMediaBytes, wholeMediaFile } from "./media-file";
import { importedFileOf, joinedFrom } from "./imported-file";
import { isHdrFile } from "@/model3d/hdr";
import { hdrPictureFile } from "./bright-photo";
import { joinBody, type JoinManifest } from "./split-upload";
import type { ImportedFile } from "@/services/storage/types";
import { checkModelFile, type ModelFileReport } from "@/model3d/check-file";
import { loadLottieTools } from "@/lottie/lottie-tools";

export interface ProcessedMediaAsset extends Omit<MediaAsset, "id"> {}

const getStorageLimitDescription = ({
	fileSize,
	availableBytes,
}: {
	fileSize: number;
	availableBytes: number | null;
}): string => {
	const fileSizeLabel = formatStorageBytes({ bytes: fileSize });

	if (availableBytes === null) {
		return getBrowserTranslator()("media.fileSize", { size: fileSizeLabel });
	}

	return getBrowserTranslator()("media.storageAvailable", {
		size: fileSizeLabel,
		available: formatStorageBytes({ bytes: availableBytes }),
	});
};

/** Loads an image element: its natural size follows the photo's orientation. */
function loadImage(url: string, signal: AbortSignal): Promise<HTMLImageElement> {
	signal.throwIfAborted();
	return new Promise((resolve, reject) => {
		const image = new window.Image();
		const cleanup = () => {
			signal.removeEventListener("abort", abort);
			image.onload = null;
			image.onerror = null;
		};
		const abort = () => {
			cleanup();
			image.removeAttribute("src");
			reject(signal.reason);
		};
		signal.addEventListener("abort", abort, { once: true });
		image.onload = () => {
			cleanup();
			resolve(image);
		};
		image.onerror = () => {
			cleanup();
			image.removeAttribute("src");
			reject(new Error("Could not load image"));
		};
		image.src = url;
	});
}

/**
 * Decodes a photo straight at thumbnail size, off the main thread: drawing the image element instead
 * decodes every pixel of it on the main thread (about 0.2 s for a 108-megapixel photo, 0.45 s for a
 * large PNG). Null when the browser cannot (an SVG, or no createImageBitmap): the element is drawn then.
 */
async function decodeAtThumbnailSize(file: Blob, size: { width: number; height: number }, signal: AbortSignal): Promise<ImageBitmap | null> {
	if (typeof createImageBitmap !== "function") return null;
	const target = thumbnailSize(size);
	const decoding = createImageBitmap(file, {
		resizeWidth: target.width, resizeHeight: target.height, resizeQuality: "high", imageOrientation: "from-image",
	});
	try {
		return await waitWithAbort(decoding, signal);
	} catch {
		// A decode that finishes after an abort is not used: release its pixels.
		void decoding.then((bitmap) => bitmap.close(), () => {});
		signal.throwIfAborted();
		return null;
	}
}

export async function generateImageThumbnail({
	url,
	file,
	signal,
}: {
	url: string;
	/** The image's file: lets the browser decode it at thumbnail size. */
	file?: Blob;
	signal: AbortSignal;
}): Promise<{ thumbnailUrl: string; width: number; height: number }> {
	const image = await loadImage(url, signal);
	try {
		const width = image.naturalWidth;
		const height = image.naturalHeight;
		const bitmap = file ? await decodeAtThumbnailSize(file, { width, height }, signal) : null;
		try {
			const thumbnailUrl = renderThumbnailDataUrl({
				width,
				height,
				draw: ({ context, width, height }) => {
					context.drawImage(bitmap ?? image, 0, 0, width, height);
				},
			});
			return { thumbnailUrl, width, height };
		} finally {
			bitmap?.close();
		}
	} catch (error) {
		signal.throwIfAborted();
		throw error instanceof Error ? error : new Error("Could not render image");
	} finally {
		image.removeAttribute("src");
	}
}

/** Reasons `processMediaFile` gives a caller (see onFailure); the editor shows them translated. */
export const UNSUPPORTED_TYPE = "The file type is not supported";
export const STORAGE_FULL = "Not enough browser storage for the file";
export const CONVERSION_CANCELLED = "The conversion was cancelled";
export const NO_SERVER = "The editor's server did not answer";
export const FFMPEG_NEEDED = "Converting this video needs FFmpeg, which was not found. Install it, restart the editor, then import the file again.";

export const FFMPEG_NEEDED_FOR_PHOTO = "Opening HEIC photos needs FFmpeg, which was not found. Install it, or use a JPEG or PNG of the photo.";

/** The server's words for an FFmpeg that is there but cannot convert (retrieval/server: cannotStartMessage, missingEncoderMessage). */
const FFMPEG_BROKEN = /^FF(?:mpeg|probe) (?:could not start|on this computer has no) /;

/** The editor's server cannot convert until its FFmpeg is installed or fixed. */
export function isFfmpegSetupProblem(reason: string): boolean {
	return reason === FFMPEG_NEEDED || reason === FFMPEG_NEEDED_FOR_PHOTO || FFMPEG_BROKEN.test(reason);
}

/** The toast button that opens Setup in a new tab, for a file refused because FFmpeg is missing. */
export function setupAction() {
	return { label: getBrowserTranslator()("media.openSetup"), onClick: () => window.open("/?tab=setup", "_blank", "noopener") };
}

/** GIFs and photos converted at once on the local server: reading ahead starts several, each an FFmpeg job. */
const GIF_CONVERSIONS_AT_ONCE = 2;
let gifConversions = 0;
let gifWaiting: (() => void)[] = [];

/** Waits for the turn of a GIF or a photo to be converted; gives the function that ends it, or null when cancelled first. */
async function gifTurn(signal: AbortSignal): Promise<(() => void) | null> {
	while (gifConversions >= GIF_CONVERSIONS_AT_ONCE && !signal.aborted) {
		await new Promise<void>((resolve) => {
			gifWaiting.push(resolve);
			signal.addEventListener("abort", () => resolve(), { once: true });
		});
	}
	if (signal.aborted) return null;
	gifConversions++;
	let ended = false;
	return () => {
		if (ended) return;
		ended = true;
		gifConversions--;
		// Every waiter looks again: one takes the turn, the others wait on.
		const waiting = gifWaiting;
		gifWaiting = [];
		for (const wake of waiting) wake();
	};
}

/** A HEIC/HEIF photo, by its first bytes: it may come without a type, or named as a JPEG. */
async function isHeifPhoto(file: File): Promise<boolean> {
	if (getMediaTypeFromFile({ file }) !== "image" || isDrawnFile(file) || isBuildingFile(file)) return false;
	const bytes = await file.slice(0, 48).arrayBuffer().then((buffer) => new Uint8Array(buffer), () => null);
	return bytes !== null && sniffUnreadableFormat(bytes) === "heif";
}

/** The photo as a JPEG from the editor's server, which every browser shows. Throws why it could not; null when no server can tell. */
async function photoAsJpeg(photo: File, signal: AbortSignal): Promise<File | null> {
	const res = await fetch("/api/agent/photo", { method: "POST", body: photo, signal }).catch((error: unknown) => {
		signal.throwIfAborted();
		console.warn("The editor's server did not answer for a photo:", error);
		return null;
	});
	if (!res || res.status === 404) return null;
	if (!res.ok) {
		const reason = await answerReason(res);
		throw new Error(res.status === 503 && !FFMPEG_BROKEN.test(reason) ? FFMPEG_NEEDED_FOR_PHOTO : reason);
	}
	const jpeg = await res.blob();
	return jpeg.type === "image/jpeg" ? new File([jpeg], `${withoutExtension(photo.name)}.jpg`, { type: jpeg.type, lastModified: photo.lastModified }) : null;
}

/** A Minecraft building as a 3D model from the editor's server, which has the game's own looks of the blocks. Throws why it could not. */
async function buildingAsModel(building: File, signal: AbortSignal): Promise<File> {
	const res = await fetch("/api/agent/building", { method: "POST", body: building, signal }).catch((error: unknown) => {
		signal.throwIfAborted();
		throw new Error(NO_SERVER, { cause: error });
	});
	if (!res.ok) throw new Error(res.status === 404 ? NO_SERVER : await answerReason(res));
	return new File([await res.blob()], `${withoutExtension(building.name)}.glb`, { type: "model/gltf-binary", lastModified: building.lastModified });
}

/**
 * `file` read for Media: probed, converted when the browser cannot use it as it is, with its thumbnail.
 * While one is read, closing the tab asks first (see core/page-work and save-manager).
 */
export async function processMediaFile(options: Parameters<typeof readMediaFile>[0]): Promise<ProcessedMediaAsset | null> {
	const done = beginPageWork();
	try {
		return await readMediaFile(options);
	} finally {
		done();
	}
}

async function readMediaFile({
	file: named,
	signal,
	onFailure,
	quiet = false,
}: {
	/** A video or sound may be on the server still (RemoteMediaFile): only the parts needed are read. */
	file: MediaFile;
	signal: AbortSignal;
	/**
	 * Why the file was not imported (an English detail, as agents read it), besides the toast. Not called when
	 * cancelled. `video` tells more of a video the browser cannot decode, when that is why.
	 */
	onFailure?: (reason: string, video?: UndecodableVideoDetails) => void;
	/** No error toast of its own: the caller sums a batch's failures up in one (see upload-toast). onFailure still says why. */
	quiet?: boolean;
}): Promise<ProcessedMediaAsset | null> {
	if (signal.aborted) return null;
	const refuse: typeof toast.error = (...args) => (quiet ? "" : toast.error(...args));
	const inParts = isRemoteMediaFile(named) && ["video", "audio"].includes(getMediaTypeFromFile({ file: named }) ?? "");
	const original = inParts ? named : await wholeMediaFile(named, signal);
	// Convert GIF to video on the local server to preserve animation and transparency.
	let file = original;
	let gifSourceFps: number | undefined;
	let hasVariableGifDelay = false;
	let stillGif = false;
	// Why the GIF stayed a still picture, from the server's answer (none when no server answered).
	let gifReason: string | null = null;
	let importedFrom: ImportedFile | undefined = joinedFrom(original);
	if (!isRemoteMediaFile(original) && (original.type === "image/gif" || (hasGenericMediaMimeType(original) && /\.gif$/i.test(original.name)))) {
		const endGifTurn = await gifTurn(signal);
		if (!endGifTurn) return null;
		try {
			const res = await fetch("/api/agent/gif", { method: "POST", body: original, signal });
			if (!res.ok) {
				gifReason = await answerReason(res);
				throw new Error(gifReason);
			}
			const converted = await res.blob();
			const type = converted.type;
			if (type !== "video/mp4" && type !== "video/webm") throw new Error("Unexpected GIF conversion format");
			const extension = type === "video/webm" ? "webm" : "mp4";
			file = new File([converted], original.name.replace(/\.gif$/i, "") + "." + extension, { type });
			// Some FFmpeg versions duplicate frames to represent GIF holds. Keep the source cadence.
			const sourceFps = Number(res.headers.get(GIF_SOURCE_FPS_HEADER));
			if (Number.isFinite(sourceFps) && sourceFps > 0) gifSourceFps = sourceFps;
			hasVariableGifDelay = res.headers.get(GIF_VARIABLE_DELAY_HEADER) === "1";
			// Choosing the same GIF again reuses this asset instead of converting it again.
			importedFrom = importedFileOf(original);
		} catch {
			if (signal.aborted) return null;
			// Said once the still picture is read: a GIF that cannot be read at all gets only the failure.
			stillGif = true;
		} finally {
			endGifTurn();
		}
	}
	// Why a HEIC photo was not converted. Safari shows it as it is; elsewhere this is why it is refused.
	let photoReason: string | null = null;
	if (!isRemoteMediaFile(original) && await isHeifPhoto(original)) {
		const endTurn = await gifTurn(signal);
		if (!endTurn) return null;
		try {
			const jpeg = await photoAsJpeg(original, signal);
			if (jpeg) {
				file = jpeg;
				// Choosing the same photo again reuses this asset instead of converting it again.
				importedFrom = importedFileOf(original);
			}
		} catch (error) {
			if (signal.aborted) return null;
			photoReason = error instanceof Error ? error.message : null;
		} finally {
			endTurn();
		}
	}
	if (!isRemoteMediaFile(original) && isBuildingFile(original)) {
		const endTurn = await gifTurn(signal);
		if (!endTurn) return null;
		try {
			file = await buildingAsModel(original, signal);
			// Choosing the same building again reuses this asset instead of making it again.
			importedFrom = importedFileOf(original);
		} catch (error) {
			if (signal.aborted) return null;
			const reason = error instanceof Error ? error.message : "Could not process the file";
			refuse(getBrowserTranslator()("media.processFileFailed", { name: original.name }), { description: localizeErrorDetail(reason, getBrowserTranslator()) });
			onFailure?.(reason);
			return null;
		} finally {
			endTurn();
		}
	}
	// A 360° photo with light brighter than white, kept as a picture that holds all of it (model3d/hdr.ts).
	if (!isRemoteMediaFile(original) && isHdrFile(original)) {
		try {
			file = await hdrPictureFile(original);
			// Choosing the same photo again reuses this asset instead of converting it again.
			importedFrom = importedFileOf(original);
		} catch (error) {
			if (signal.aborted) return null;
			const reason = error instanceof Error ? error.message : "Could not process the file";
			refuse(getBrowserTranslator()("media.processFileFailed", { name: original.name }), { description: localizeErrorDetail(reason, getBrowserTranslator()) });
			onFailure?.(reason);
			return null;
		}
	}
	if (signal.aborted) return null;
	let fileType = getMediaTypeFromFile({ file });

	if (!fileType) {
		// A HEIC photo or an AVI the system gave no type says what it is and what to convert it to.
		const formatReason = await unreadableFormatReason(partsOf(file));
		if (signal.aborted) return null;
		refuse(getBrowserTranslator()("media.unsupportedType", { name: file.name }), formatReason ? { description: localizeErrorDetail(formatReason, getBrowserTranslator()) } : undefined);
		onFailure?.(formatReason ?? UNSUPPORTED_TYPE);
		return null;
	}

	const storageCheck = await storageService.canStoreFile({
		size: file.size,
	});
	if (signal.aborted) return null;

	if (!storageCheck.canStore) {
		refuse(getBrowserTranslator()("media.fileStorageFull", { name: file.name }), {
			description: getStorageLimitDescription({
				fileSize: file.size,
				availableBytes: storageCheck.availableBytes,
			}),
		});
		onFailure?.(STORAGE_FULL);
		return null;
	}

	let thumbnailUrl: string | undefined;
	let url: string | undefined;
	let duration: number | undefined;
	let width: number | undefined;
	let height: number | undefined;
	let fps: number | undefined;
	let hasAudio: boolean | undefined;
	let audioTracks: number | undefined;

	try {
		// Every kind but video and sound was read whole above.
		if (isRemoteMediaFile(file)) {
			url = file.url;
		} else if (isLottieFile(file)) {
			// The player comes with the first Lottie. It checks the file, reads its size and length (a new clip
			// of it is as long as the animation) and draws the thumbnail, which keeps its transparency.
			const { probeLottie } = await waitWithAbort(loadLottieTools(), signal);
			const probe = await probeLottie(file, signal);
			width = probe.width;
			height = probe.height;
			duration = probe.duration;
			thumbnailUrl = probe.thumbnailUrl;
		} else if (fileType === "lut") {
			// Read whole once, so a damaged one is refused here with its reason instead of failing a frame later.
			const cube = await readCubeFile(file);
			thumbnailUrl = await lutThumbnail(cube);
		} else if (isModelFile(file)) {
			let report: ModelFileReport;
			try {
				report = await checkModelFile(file);
			} catch (error) {
				if (signal.aborted) return null;
				const message = error instanceof Error ? error.message : "Could not process the file";
				refuse(getBrowserTranslator()("media.processFileFailed", { name: file.name }), { description: localizeErrorDetail(message, getBrowserTranslator()) });
				onFailure?.(message);
				return null;
			}
			if (signal.aborted) return null;
			if (report.unreadableImages > 0) {
				toast.warning(getBrowserTranslator()("media.modelTexturesUnreadable", { name: file.name, count: report.unreadableImages }));
			}
			width = 512;
			height = 512;
		} else if (fileType === "image") {
			url = URL.createObjectURL(file);
			const result = await generateImageThumbnail({ url, file, signal }).catch(async (error: unknown) => {
				// A HEIC photo in a browser that cannot decode it says so, and what to use instead.
				const unreadable = !signal.aborted && error instanceof Error && error.message === "Could not load image";
				const reason = unreadable ? photoReason ?? await unreadableFormatReason(partsOf(file)) : null;
				throw reason ? new Error(reason) : error;
			});
			thumbnailUrl = result.thumbnailUrl;
			width = result.width;
			height = result.height;
		}
		if (fileType === "video") {
			// A codec the browser cannot decode, and whether the editor's server could convert it (null: not asked,
			// or no answer). A GIF it converted already says its FFmpeg is there.
			let undecodable: UndecodableVideo | undefined;
			let ffmpegAvailable: boolean | null = file !== original ? true : null;
			let conversionFailed = false;
			try {
				let videoData: VideoFileData;
				try {
					videoData = await readVideoFile({ file, signal });
				} catch (error) {
					if (error instanceof UndecodableVideo) undecodable = error;
					// A codec the browser has no decoder for (SpeedHQ, ProRes, HEVC in some browsers) is converted
					// on the editor's server; without FFmpeg there, the file is refused with the codec's reason.
					// Without WebCodecs no video decodes at all, converted or not.
					if (!(error instanceof UndecodableVideo) || file !== original || signal.aborted || typeof VideoDecoder === "undefined") throw error;
					const converted = await wholeMediaFile(file, signal).then((whole) => convertVideo({ file: whole, signal })).catch((failed: unknown) => {
						// No FFmpeg there, or one that cannot convert, is said before anything is sent.
						ffmpegAvailable = !(failed instanceof Error && isFfmpegSetupProblem(failed.message));
						conversionFailed = true;
						throw failed;
					});
					if (!converted) throw error;
					ffmpegAvailable = true;
					// A converted file this browser still cannot decode is refused with the original's reason.
					videoData = await readVideoFile({ file: converted, signal }).catch((again: unknown) => {
						throw again instanceof UndecodableVideo ? error : again;
					});
					file = converted;
					url = undefined;
					// Choosing the same file again reuses this asset instead of converting it again.
					importedFrom = importedFileOf(original);
				}
				if (signal.aborted) return null;
				duration = videoData.duration;
				width = videoData.width;
				height = videoData.height;
				const sourceFps = gifSourceFps ?? videoData.fps;
				fps = Number.isFinite(sourceFps) && sourceFps > 0 ? sourceFps : undefined;
				hasAudio = videoData.hasAudio;
				if (videoData.audioTracks > 1) audioTracks = videoData.audioTracks;
				thumbnailUrl = videoData.thumbnailUrl ?? undefined;

				if (videoData.hdr) {
					toast.warning(getBrowserTranslator()("media.hdrAsSdr", { name: file.name }), {
						description: getBrowserTranslator()("media.hdrAsSdrDetail"),
					});
				}
				if (videoData.audioUnavailable) {
					toast.warning(getBrowserTranslator()("media.audioUnavailable", { name: file.name }), {
						description: getBrowserTranslator()("media.audioUnavailableDetail"),
					});
				}
			} catch (error) {
				// The system names a WebM, MKV or MP4 file video by its extension, also when it holds only sound.
				// Only a file without a picture track can be that: after any other failure the track was there
				// (a codec without a decoder, a cut-off tail) or the file did not open, so it is not opened again.
				const noPictureTrack = error instanceof Error && error.message === NO_VIDEO_TRACK;
				if (!signal.aborted && noPictureTrack && (await isSoundOnly({ file, signal }))) {
					fileType = "audio";
				} else {
					// A conversion cancelled from its toast closes that toast and says no more; the caller still learns why.
					const cancelled = error instanceof Error && error.message === CONVERSION_CANCELLED;
					// A container the reader does not open (AVI, FLV, WMV, MPG) says so, instead of "no video track".
					const formatReason = signal.aborted || cancelled ? null : await unreadableFormatReason(partsOf(file));
					const message = formatReason ?? (
						error instanceof Error
							? error.message
							: getBrowserTranslator()("media.videoProcessFailed"));

					if (!signal.aborted) {
						if (!cancelled) {
							const t = getBrowserTranslator();
							refuse(t("media.processFileFailed", { name: file.name }), {
								description: localizeErrorDetail(message, t),
								// FFmpeg missing or broken: Setup says how to install it.
								...(isFfmpegSetupProblem(message) && { action: setupAction() }),
							});
						}
						// More of the codec when it is why: the browser had no decoder, and no conversion made one it has.
						const video = undecodable && !formatReason && (error === undecodable || conversionFailed)
							? { codec: undecodable.codec, hasAlpha: undecodable.hasAlpha, target: undecodable.target, ffmpegAvailable }
							: undefined;
						onFailure?.(formatReason ?? (error instanceof Error ? error.message : "Could not process video"), video);
					}
					return null;
				}
			}
		}
		if (fileType === "audio") {
			// Refused with its reason, instead of a clip that plays silent (a format or codec the editor
			// cannot decode) or falls silent early (an M4A cut short).
			const problem = await audioFileProblem({ file, signal });
			if (problem) {
				releaseMediaAssetUrls({ url, thumbnailUrl });
				if (!signal.aborted) {
					refuse(getBrowserTranslator()("media.processFileFailed", { name: file.name }), { description: localizeErrorDetail(problem, getBrowserTranslator()) });
					onFailure?.(problem);
				}
				return null;
			}
			url = mediaFileUrl(file);
			// The browser's player reads the length, or the file itself where the player cannot: a stream
			// without a duration header (WebM/Opus, Ogg) reports Infinity. Of an MP3 or raw AAC it is read first, as the player may guess.
			duration = await readAudioDuration({ file, guessed: true, signal });
			if (!(duration > 0)) duration = await getAudioDuration({ url, signal }).catch((error: unknown) => {
				signal.throwIfAborted();
				if (error instanceof Error && error.message === "Could not load media") return Number.NaN;
				throw error;
			});
			if (!Number.isFinite(duration) || duration <= 0) duration = await readAudioDuration({ file, signal });
			if (!Number.isFinite(duration) || duration <= 0) {
				throw new Error("The file does not have a finite audio duration");
			}
		}

		if (signal.aborted) {
			releaseMediaAssetUrls({ url, thumbnailUrl });
			return null;
		}
		url ??= mediaFileUrl(file);
		if (stillGif) {
			const t = getBrowserTranslator();
			toast.error(t("media.gifFallback", { name: original.name }), gifReason ? { description: localizeErrorDetail(gifReason, t) } : undefined);
		}
		return {
			name: file.name, type: fileType, file, url, thumbnailUrl, duration, width, height, fps, hasAudio,
			...(hasVariableGifDelay && { hasVariableGifDelay }),
			...(importedFrom && { importedFrom }),
			...(audioTracks && { audioTracks }),
		};
	} catch (error) {
		releaseMediaAssetUrls({ url, thumbnailUrl });
		if (!signal.aborted) {
			console.error("Error processing file:", file.name, error);
			const reason = error instanceof Error && error.message ? error.message : null;
			// Why it failed, under the name: a HEIC photo, a damaged picture.
			refuse(getBrowserTranslator()("media.processFailed", { name: file.name }), reason ? {
				description: localizeErrorDetail(reason, getBrowserTranslator()), ...(isFfmpegSetupProblem(reason) && { action: setupAction() }),
			} : undefined);
			onFailure?.(reason ?? "Could not process the file");
		}
		return null;
	}
}

/**
 * The reason in a failed answer from the editor's server: the `error` of a JSON body, else its text (a
 * refused request answers in plain text), else its status.
 */
async function answerReason(res: Response): Promise<string> {
	const text = (await res.text().catch(() => "")).trim();
	try {
		const body: unknown = JSON.parse(text);
		if (body && typeof body === "object" && "error" in body && typeof body.error === "string") return body.error;
	} catch {
		// Not JSON: the text itself, unless it is a page.
	}
	return text && !text.startsWith("<") && text.length <= 300 ? text : `HTTP ${res.status}`;
}

/** Whether the browser decodes ordinary 8-bit H.264: some Chromium builds have no H.264 decoder at all. */
async function decodesH264(): Promise<boolean> {
	try {
		return (await VideoDecoder.isConfigSupported({ codec: "avc1.640028", codedWidth: 1920, codedHeight: 1080 })).supported === true;
	} catch {
		return false;
	}
}

/**
 * The toast's text for a conversion's progress: its stage, percent, and time left once it is known. `ahead`: the
 * videos of this page before it in line, while it waits for them; unknown when the server makes it wait.
 */
export function conversionMessage(name: string, progress: ConvertProgress | null, ahead?: number, joining = false): { title: string; description?: string } {
	const t = getBrowserTranslator();
	if (progress?.stage === "waiting") return { title: ahead ? t("media.convertWaitingAhead", { name, count: ahead }) : t("media.convertWaiting", { name }) };
	if (progress?.stage !== "converting" || progress.fraction === null) return { title: t(joining ? "split.joining" : "media.converting", { name }) };
	const title = t(joining ? "split.joiningPercent" : "media.convertingPercent", { name, percent: Math.floor(progress.fraction * 100) });
	const left = progress.secondsLeft;
	if (left === null) return { title };
	return { title, description: timeLeftMessage(t, left) };
}

// One conversion is sent at a time: each holds a connection to the server while it runs, and a page
// gets only a few connections to it (the editor's saves and media reads need theirs).
let lastConversion: Promise<unknown> = Promise.resolve();
/** This page's conversions in line, the one being sent first; each that waits says how many are ahead of it. */
const inLine: { refresh: () => void }[] = [];

/**
 * Why the editor's server cannot convert, when it says so: its FFmpeg cannot start, or FFMPEG_NEEDED. Null
 * when it can, or cannot tell (no editor server, a network error). The server remembers a yes, so asking costs little.
 */
async function ffmpegProblem(signal: AbortSignal): Promise<string | null> {
	const res = await fetch("/api/agent/video-convert", { cache: "no-store", signal }).catch((error: unknown) => {
		signal.throwIfAborted();
		console.warn("Could not ask the editor's server for FFmpeg:", error);
		return null;
	});
	return res?.status === 503 ? setupReason(res) : null;
}

/** A 503 from the editor's server: its FFmpeg's own problem (no VP9 encoder, cannot start), else FFMPEG_NEEDED. */
async function setupReason(res: Response): Promise<string> {
	const reason = await answerReason(res);
	return FFMPEG_BROKEN.test(reason) ? reason : FFMPEG_NEEDED;
}

/** Whether the editor's server can convert, or cannot tell. */
export const canConvert = async (signal: AbortSignal): Promise<boolean> => (await ffmpegProblem(signal)) === null;

const withoutExtension = (name: string) => name.replace(/\.[^./\\]+$/, "") || name;
const extensionOf = (type: string) => (type === "video/webm" ? "webm" : "mp4");

/**
 * The parts of one recording joined on the editor's server into one video named `name` (see split-upload-server),
 * called `label` while it runs, with the same toast, progress and Cancel as a conversion, and the same reasons thrown.
 */
export async function joinOnServer({ name, label, files, manifest, signal }: { name: string; label: string; files: readonly File[]; manifest: JoinManifest; signal: AbortSignal }): Promise<File> {
	const done = beginPageWork();
	try {
		const made = await onServer({ name: label, url: "/api/agent/video-join", body: joinBody(manifest, files), signal, joining: true });
		if (!made) throw new Error(NO_SERVER);
		return new File([made], `${name}.${extensionOf(made.type)}`, { type: made.type });
	} finally {
		done();
	}
}

/**
 * `file` converted on the editor's server into a video this browser decodes (see video-convert-server):
 * VP9 WebM when it has transparent pixels, H.264 MP4 otherwise. Null when there is no editor server to
 * convert on; without FFmpeg there it throws FFMPEG_NEEDED (or why its FFmpeg cannot convert), a conversion
 * that fails throws its reason, and
 * one cancelled from its toast CONVERSION_CANCELLED. The toast follows the server's progress events while it runs.
 */
async function convertVideo({ file, signal }: { file: File; signal: AbortSignal }): Promise<File | null> {
	const converted = await onServer({ name: file.name, url: "/api/agent/video-convert", body: file, signal });
	return converted && new File([converted], `${withoutExtension(file.name)}.${extensionOf(converted.type)}`, { type: converted.type });
}

/** Sends `body` to be made into one video and gives it back, MP4 or WebM by its type (see convertVideo). */
async function onServer({ name, url, body, signal, joining = false }: { name: string; url: string; body: Blob; signal: AbortSignal; joining?: boolean }): Promise<Blob | null> {
	// Nothing is sent, and no conversion toast shown, when the server has no FFmpeg to convert with.
	const problem = await ffmpegProblem(signal);
	if (problem) throw new Error(problem);
	const t = getBrowserTranslator();
	const cancel = new AbortController();
	const both = AbortSignal.any([signal, cancel.signal]);
	const id = `convert-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
	// A toast swiped away stays away: showing the next progress under its id would bring it back.
	let hidden = false;
	const turn = { refresh: () => {} };
	const show = (progress: ConvertProgress | null, ahead?: number) => {
		if (hidden || both.aborted) return;
		const { title, description } = conversionMessage(name, progress, ahead, joining);
		toast.loading(title, {
			id, description,
			action: { label: t("common.cancel"), onClick: () => cancel.abort() },
			onDismiss: () => { hidden = true; },
		});
	};
	const stopped = (error: unknown): never => {
		signal.throwIfAborted();
		if (cancel.signal.aborted) throw new Error(CONVERSION_CANCELLED);
		throw error;
	};
	const previous = lastConversion;
	let endTurn = () => {};
	const ended = new Promise<void>((resolve) => { endTurn = resolve; });
	// The next conversion waits for this one and every one before it, even when this one is cancelled
	// while it still waits its turn.
	lastConversion = previous.then(() => ended);
	let events: EventSource | null = null;
	inLine.push(turn);
	let waiting = true;
	// Said again each time one before it leaves the line.
	turn.refresh = () => {
		const ahead = inLine.indexOf(turn);
		if (waiting && ahead > 0) show({ stage: "waiting" }, ahead);
	};
	try {
		if (inLine.length > 1) turn.refresh();
		else show(null);
		await waitWithAbort(previous, both).catch(stopped);
		waiting = false;
		show(null);
		events = typeof EventSource === "function" ? new EventSource(`/api/agent/video-convert?progress=${id}`) : null;
		events?.addEventListener("progress", (event) => {
			try {
				show(JSON.parse((event as MessageEvent<string>).data) as ConvertProgress);
			} catch {
				// A malformed event leaves the toast as it was.
			}
		});
		events?.addEventListener("done", () => events?.close());
		let res: Response;
		try {
			res = await fetch(url, {
				method: "POST", body, signal: both,
				headers: { [CONVERT_ID_HEADER]: id, ...((await decodesH264()) ? {} : { [VIDEO_TARGET_HEADER]: "vp9" }) },
			});
		} catch (error) {
			signal.throwIfAborted();
			if (cancel.signal.aborted) throw new Error(CONVERSION_CANCELLED);
			console.warn("The video could not be sent for conversion:", error);
			return null;
		}
		if (res.status === 503) throw new Error(await setupReason(res));
		if (res.status === 404) return null;
		if (!res.ok) {
			const answer: unknown = await res.json().catch(() => null);
			if (both.aborted) stopped(null);
			const reason = answer && typeof answer === "object" && "error" in answer && typeof answer.error === "string" ? answer.error : null;
			throw new Error(reason ?? `The video could not be converted: HTTP ${res.status}`);
		}
		const type = res.headers.get("Content-Type");
		if (type !== "video/webm" && type !== "video/mp4") throw new Error("The video could not be converted: unexpected format");
		const made = await res.blob().catch(stopped);
		return made.type === type ? made : made.slice(0, made.size, type);
	} finally {
		events?.close();
		toast.dismiss(id);
		waiting = false;
		inLine.splice(inLine.indexOf(turn), 1);
		for (const other of inLine) other.refresh();
		endTurn();
	}
}

/** The file's parts for unreadableFormatReason: read from the server for a file that is there still. */
const partsOf = (file: MediaFile): FileParts => isRemoteMediaFile(file)
	? { size: file.size, slice: (start, end) => ({ arrayBuffer: async () => (await readMediaBytes(file, start, end)).buffer }) }
	: file;

/**
 * True for a file with sound and no picture track at all. A video whose picture cannot be decoded
 * (a codec the browser lacks) still has its track, so it is not taken for sound.
 */
async function isSoundOnly({ file, signal }: { file: MediaFile; signal: AbortSignal }): Promise<boolean> {
	const input = openAudioInput(file);
	try {
		const [video, audio] = await waitWithAbort(Promise.all([input.getPrimaryVideoTrack(), input.getPrimaryAudioTrack()]), signal);
		return !video && !!audio;
	} catch {
		return false;
	} finally {
		input.dispose();
	}
}

const getAudioDuration = ({ url, signal }: { url: string; signal: AbortSignal }): Promise<number> => {
	signal.throwIfAborted();
	return new Promise((resolve, reject) => {
		const element = document.createElement("audio");
		const cleanup = () => {
			signal.removeEventListener("abort", abort);
			element.onloadedmetadata = null;
			element.onerror = null;
			element.removeAttribute("src");
			element.load();
		};
		const abort = () => {
			cleanup();
			reject(signal.reason);
		};
		signal.addEventListener("abort", abort, { once: true });
		element.onloadedmetadata = () => {
			resolve(element.duration);
			cleanup();
		};

		element.onerror = () => {
			reject(new Error("Could not load media"));
			cleanup();
		};

		element.src = url;
		element.load();
	});
};
