import { saysDiskFull } from "@/services/storage/disk-full";
import { getCanvasIssueMessage } from "./canvas-messages";
import type { createTranslator, StaticMessageKey } from "./translate";

// Protocol messages are stable. Translate known details where they are shown to people.
const messageKeys = new Map<string, StaticMessageKey>([
	["Another tab changed the saved project", "storage.conflict"],
	// Opening a project saved as one file (storage/server/project-file).
	["This is not a bopcut project file.", "projectFile.notProjectFile"],
	["This is not a bopcut project file, or it was cut off before its end.", "projectFile.notProjectFileOrCut"],
	["This project file was made by a newer bopcut. Update bopcut, then open it again.", "projectFile.newer"],
	["The project file was cut off before its end: it was not saved or sent whole.", "projectFile.cutOff"],
	["The disk is full. Free some space, then open the project file again.", "projectFile.diskFull"],
	["url must be an http(s) link", "retrieval.url"],
	["start is required (seconds, 1:02:03, or a link with t=)", "retrieval.startRequired"],
	["start is not a valid time", "retrieval.invalidStart"],
	["end or duration is required", "retrieval.endRequired"],
	["end is not a valid time", "retrieval.invalidEnd"],
	["end must be after start", "retrieval.endOrder"],
	["this is a playlist link; use the link of one video", "retrieval.playlist"],
	["not a valid link", "retrieval.invalidLink"],
	["links to this machine or the local network are not fetched (set BOPENCUT_ALLOW_PRIVATE_URLS=1 to allow)", "retrieval.privateLink"],
	["too many redirects", "retrieval.redirects"],
	["nothing was downloaded: the link has no video that can be fetched", "retrieval.noDownload"],
	["the live stream has nothing to fetch yet; try again in a moment", "retrieval.liveEmpty"],
	["this live stream is encrypted and cannot be fetched", "retrieval.liveEncrypted"],
	["this live stream has no playlist that can be read while it runs; use it once the replay is available", "retrieval.liveNoPlaylist"],
	["the live stream is over; use it once its replay is available", "retrieval.liveOver"],
	["A live stream has no captions while it runs. To read what is said in it, paste a speech-to-text key of Groq, OpenRouter or Google in the Setup tab of the home page.", "said.needsKey"],
	["At most an hour can be heard at once. Pass a shorter part.", "said.tooLong"],
	["This video has no live chat to read. Only the replay of a stream has one, and only when its chat was left on.", "said.noChat"],
	["The chat of a stream can be read once the stream is over and its replay is up.", "said.chatLater"],
	["The recording is too long to transcribe in one request (about an hour at most).", "speech.tooLong"],
	["The speech-to-text service took too long to answer.", "speech.tookTooLong"],
	["The speech-to-text service sent no word timings.", "speech.noTimings"],
	["the link gave an empty file", "retrieval.emptyFile"],
	["SVG images are not supported; use a PNG or JPEG of it", "retrieval.svg"],
	["HEIC/HEIF photos are not supported; use a JPEG or PNG of it", "retrieval.heif"],
	["yt-dlp failed while using the private cookie copy", "retrieval.cookieCopyFailed"],
	["yt-dlp failed to initialize private cookies; check its configuration and version", "retrieval.cookieInitFailed"],
	["No drawn character was found in this part. This finds anime characters and VTubers, not real people.", "character.noneFound"],
	["Nothing to cut out was found in this box. Draw it around one whole character or thing.", "character.noneInBox"],
	["This needs a graphics card that Chrome or Edge can use, and the hidden browser found none.", "character.noGraphicsCard"],
	["Cut a character out of at most 5 minutes at a time: pass start and end.", "character.tooLong"],
	["Follow a character through at most 2 minutes at a time: pass start and end.", "character.pickTooLong"],
	["There is too little detail in the area to follow it by. Draw it around something with edges or corners, or leave out --follow.", "removeArea.nothingToFollow"],
	["An area is followed for at most 10 minutes at a time: pass --start and --end.", "removeArea.followTooLong"],
	["The check was cancelled.", "accounts.checkCancelled"],
	["yt-dlp did not read any cookies from this browser.", "accounts.noCookiesRead"],
	["the fetched file could not be read", "retrieval.unreadable"],
	["The full version is not as long as the light one: the video changed on its page", "fullVersion.lengthDiffers"],
	["The fetched video is not there any more", "fullVersion.fileGone"],
	["Not a fetched video", "retrieval.unreadable"],
	["the saved file could not be read", "sounds.unreadable"],
	["Openverse is busy (too many searches from this computer); try again in a minute", "sounds.openverseBusy"],
	["Failed to load sounds", "sounds.loadFailed"],
	["Failed to load saved sounds", "sounds.savedLoadFailed"],
	["Failed to submit", "feedback.submitFailed"],
	["No audio track found", "media.noAudioTrack"],
	["No video track found in the file", "media.noVideoTrack"],
	["The file has no video to convert", "media.convertNoVideo"],
	["The conversion was cancelled", "media.convertCancelled"],
	["The parts did not arrive whole. Import them again.", "split.cutShort"],
	["The first part has no video to join", "split.noVideo"],
	["The editor's server did not answer", "split.noServer"],
	["The voice service takes no more for now: the limit of this key is reached. Try again later.", "readAloud.limit"],
	["The voice service took too long to answer.", "readAloud.tooSlow"],
	["The voice service sent no sound.", "readAloud.noSound"],
	["The upload stopped before it finished. Check the connection, then import the file again.", "media.uploadStalled"],
	["Opening HEIC photos needs FFmpeg, which was not found. Install it, or use a JPEG or PNG of the photo.", "media.photoNeedsFfmpeg"],
	["The FFmpeg on this computer is too old to open HEIC photos. Update it to 7.1 or newer, or use a JPEG or PNG of the photo.", "media.photoOldFfmpeg"],
	["The file is not a HEIC photo this editor can read; use a JPEG or PNG of it", "media.photoUnreadable"],
	["Minecraft: Java Edition was not found on this computer. The looks of the blocks come from it: install it and start the newest version once, or set BOPENCUT_MINECRAFT to a version's .jar file.", "media.buildingNeedsMinecraft"],
	["Nothing of this building can be shown.", "media.buildingEmpty"],
	["Converting this video needs FFmpeg, which was not found. Install it, restart the editor, then import the file again.", "media.convertNeedsFfmpeg"],
	["This video's file format (AVI, FLV, WMV or MPG) is not supported; convert it to MP4", "media.videoContainerUnsupported"],
	["Could not load image", "media.imageUnreadable"],
	["The file does not have a finite audio duration", "media.invalidAudioDuration"],
	["The track has missing packet data", "media.incompleteTrack"],
	["This recording did not finish: the file has no index at its end, so its length and tracks cannot be read. Import a finished recording, or repair a copy with a recovery tool.", "media.unfinishedRecording"],
	["This sound cannot be decoded here. Convert it to WAV, MP3, M4A or FLAC.", "media.undecodableAudio"],
	["No video frames could be decoded", "media.noDecodedFrames"],
	["The file does not have a finite video duration", "media.invalidVideoDuration"],
	["H.264 cannot be decoded in this browser. Open the editor in Chrome, Edge or Safari, or convert the file to VP9 WebM.", "media.codecUnsupportedH264"],
	["The file type is not supported", "media.reasonUnsupportedType"],
	["The 3D model file is incomplete or damaged", "media.modelDamaged"],
	["This is not a glTF 2.0 model", "media.modelNotGltf2"],
	["This FBX is older than FBX 7 (2011)", "media.modelOldFbx"],
	["glTF resources must be embedded; use GLB or a self-contained glTF", "media.modelExternal"],
	["The 3D model declares more geometry than can be drawn", "media.modelTooLarge"],
	["The 3D model already has a skeleton", "rigTool.hasBones"],
	["This file is not a Lottie animation", "media.lottieNotLottie"],
	["The Lottie animation could not be read", "media.lottieUnreadable"],
	["The Lottie animation is larger than 64 MB", "media.lottieTooLarge"],
	["The file is not a LUT: it has no LUT_3D_SIZE or LUT_1D_SIZE before its colors", "media.lutNoSize"],
	["The LUT holds both a 1D and a 3D table; export it as one of them", "media.lutTwoTables"],
	["The LUT is damaged: its DOMAIN_MIN is not below its DOMAIN_MAX", "media.lutDomain"],
	["The file is too large to be a LUT", "media.lutTooLarge"],
	["This is not an .hdr picture (it does not start with #?RADIANCE).", "media.hdrNot"],
	["This .hdr is empty or larger than 8192 by 4096.", "media.hdrTooLarge"],
	["Not enough browser storage for the file", "media.reasonStorageFull"],
	["Could not process the file", "media.reasonProcessFailed"],
	["Could not process video", "media.videoProcessFailed"],
	["The file is not a GIF", "media.gifNotGif"],
	["The GIF has no frames to convert", "media.gifNoFrames"],
	["The GIF is missing frame timing", "media.gifNoTiming"],
	// A request the editor's server refused (agent/origin): opened under another name, or from another site.
	["This server only answers to requests addressed to this machine (localhost).", "server.notLocalhost"],
	["Requests from other sites are refused.", "server.crossSite"],
	["media could not be imported", "media.reasonNotImported"],
	["this is not a bopcut template", "template.notTemplate"],
	["this template was made with a newer bopcut", "template.madeNewer"],
	["larger than 8 MB", "template.tooLarge"],
	["The templates could not be reached", "template.loadFailed"],
	["Could not load text presets", "text.presetsLoadFailed"],
	["Invalid preset list", "text.invalidPresetList"],
	["Could not save text preset", "text.presetSaveFailed"],
	["Could not delete text preset", "text.presetDeleteFailed"],
	["Unsupported subtitle format", "captions.unsupportedFormat"],
	["Ignored unsupported ASS style features such as outline, shadow, rotation, or scaling.", "captions.assStylesIgnored"],
	["Cannot delete main scene", "timeline.cannotDeleteMain"],
	["Scene is used by a compound clip", "timeline.sceneInUse"],
	["Compound clip was not created", "timeline.compoundNotCreated"],
	["A rename of this project is still being saved; try again in a moment", "projects.renamePending"],
	["The project kept changing while it was reopened", "projects.changedWhileOpening"],
	["This project was made with a newer version of bopcut. Update bopcut to open it.", "projects.newerVersion"],
	["This project does not have a valid version. Open it with a compatible editor and save it again.", "projects.invalidVersion"],
	["a save of it is still running; try again in a moment", "projects.savePending"],
	["The project kept changing; try again", "storage.projectChanging"],
	["The project was deleted; not saved", "storage.projectDeleted"],
	["The editor's server does not answer", "storage.serverAway"],
	["This project is being deleted", "projects.deleting"],
	["the project is still loading", "projects.stillLoading"],
	// Line up by sound (multicam/line-up-server).
	["The sound comparison did not answer.", "lineUp.noAnswer"],
	["saving is off", "storage.saveOff"],
	["save did not finish", "storage.saveIncomplete"],
	["save did not finish; it is retried in the background", "storage.saveRetryBackground"],
	["Unknown export error", "export.unknownError"],
	["No active project", "projects.noneActive"],
	["Project is empty", "export.empty"],
	["Clipboard image copy is not supported in this browser", "preview.clipboardUnavailable"],
	["No project or scene to capture", "preview.noSnapshotScene"],
	["Scene not found", "timeline.sceneNotFound"],
	["Failed to create image", "preview.imageCreationFailed"],
	["Unknown error", "common.unknownError"],
	["an op of this atomic draft failed; nothing was applied", "agentToast.atomicFailed"],
	["every op was stale; nothing was applied (re-read the snapshot and resend)", "agentToast.allStale"],
	["no op could be applied; nothing was applied", "agentToast.noOpsApplied"],
	["another project was opened before the draft ran; nothing was applied", "agentToast.projectSwitched"],
	["the project was still opening when the draft ran; nothing was applied, resend", "agentToast.projectOpening"],
	["no project was open when the draft was queued", "agentToast.noProject"],
	["basedOn must be the syncedAt string of a snapshot", "agentToast.invalidBase"],
	["basedOn is unknown (the editor reloaded or the snapshot is too old); re-read the snapshot and resend", "agentToast.unknownBase"],
	["basedOn belongs to a different project or root scene; re-read the snapshot and resend", "agentToast.wrongBase"],
	["Canvas width and height must be positive whole numbers.", "settings.canvasInvalid"],
	["Graphics device is starting or recovering. Try again when it is ready.", "export.graphicsNotReady"],
	["Graphics device was lost. Try again after graphics recovery.", "export.graphicsLost"],
	["The graphics surface is temporarily unavailable. Try again.", "export.graphicsSurface"],
	["Failed to get target canvas context", "preview.canvasContextFailed"],
	["Without a voice separation command, the voice is told from the music by when words are said, and this recording has no words yet: get its words first (get_words, or Captions in the editor).", "separate.needsWords"],
	["Without a voice separation command, the music is learned where nobody speaks, and there is hardly such a moment here: take a longer range.", "separate.needsPause"],
	["No active scene.", "timeline.noActiveScene"],
	["No elements to put in a compound clip", "timeline.compoundEmpty"],
	["Some selected elements were not found in the scene", "timeline.compoundSelectionMissing"],
	["These clips cannot be grouped without changing the layer order. Include the overlapping clips or select fewer clips.", "timeline.compoundLayerConflict"],
	["Compound clip not found", "timeline.compoundNotFound"],
	["This version is no longer kept", "versions.gone"],
	["an export is running; restore the version once it is done", "versions.exportRunning"],
	["another project was opened; nothing was restored", "versions.projectChanged"],
	["the user kept dragging on the timeline; nothing was restored", "versions.dragging"],
	["this version has no timeline", "versions.noTimeline"],
	["restore-version must be the only op of its draft", "agentToast.draftDetails"],
	["restore-version needs the id of a version (list_versions)", "agentToast.draftDetails"],
]);

/** A storage route's own words, taken out of the JSON it answers with. */
function storageError(body: string): string {
	try {
		const { error } = JSON.parse(body) as { error?: unknown };
		return typeof error === "string" ? error : body;
	} catch {
		return body;
	}
}

export function localizeErrorDetail(detail: string, t: ReturnType<typeof createTranslator>): string {
	const key = messageKeys.get(detail);
	if (key) return t(key);

	let match: RegExpExecArray | null;
	if ((match = /^The (\d+) × (\d+) canvas exceeds this graphics device’s limit of (\d+) pixels per side\. Reduce the canvas size in Project Settings\.$/.exec(detail))) {
		return getCanvasIssueMessage({
			kind: "canvasOverLimit",
			width: Number(match[1]),
			height: Number(match[2]),
			max: Number(match[3]),
		}, t);
	}
	if ((match = /^section is (\d+) s; the limit is (\d+) s \(whole videos are not fetched\)$/.exec(detail))) {
		return t("retrieval.sectionLimit", { seconds: match[1], limit: match[2] });
	}
	if ((match = /^nothing was downloaded: the link has no video, is a live stream that is still running, or is longer than ([\d:]+)$/.exec(detail))) {
		return t("retrieval.noVideo", { limit: match[1] });
	}
	if (detail.startsWith("captions unavailable.")) return t("said.noCaptions");
	if ((match = /^The speech-to-text service on this computer does not answer at (\S+)\. Start it and try again\.$/.exec(detail))) {
		return t("speech.localAway", { address: match[1] });
	}
	if ((match = /^The speech-to-text service answered (\d+)(?:: ([\s\S]+))?$/.exec(detail))) {
		return match[2] ? t("speech.answeredDetail", { status: match[1], detail: match[2] }) : t("speech.answered", { status: match[1] });
	}
	if ((match = /^the live stream has not reached ([\d:.]+) yet; it can give ([\d:]+) to ([\d:]+) now$/.exec(detail))) {
		return t("retrieval.liveAhead", { time: match[1], from: match[2], to: match[3] });
	}
	if ((match = /^the live stream no longer goes back to ([\d:.]+); it can give ([\d:]+) to ([\d:]+) now, and the rest once its replay is available$/.exec(detail))) {
		return t("retrieval.liveBehind", { time: match[1], from: match[2], to: match[3] });
	}
	if ((match = /^the link's host could not be resolved: (.+)$/.exec(detail))) {
		return t("retrieval.host", { host: match[1] });
	}
	if (/^This (?:is no building from Minecraft|building is damaged)\b/.test(detail)) return t("media.buildingDamaged");
	if (/^This building is from before Minecraft 1\.13\b/.test(detail)) return t("media.buildingOld");
	if (/^This building (?:is too large|has more than)\b/.test(detail)) return t("media.buildingTooLarge");
	if ((match = /^the file is larger than (\d+) MB$/.exec(detail))) {
		return t("retrieval.fileSize", { size: match[1] });
	}
	if ((match = /^the link answered (\d+)$/.exec(detail))) {
		return t("retrieval.httpStatus", { status: match[1] });
	}
	if ((match = /^the link is not a supported image, video or sound \((.+)\)$/.exec(detail))) {
		return t("retrieval.unsupported", { type: match[1] });
	}
	if ((match = /^request failed \((\d+)\)$/.exec(detail))) {
		return t("network.requestFailed", { status: match[1] });
	}
	if ((match = /^Failed to fetch: (\d+)$/.exec(detail))) {
		return t("network.fetchFailed", { status: match[1] });
	}
	if ((match = /^Stripped unsupported ASS inline override tags from (\d+) subtitle cue\(s\)\.$/.exec(detail))) {
		return t("captions.assTagsStripped", { count: match[1] });
	}
	if ((match = /^Ignored ASS event effects in (\d+) subtitle cue\(s\)\.$/.exec(detail))) {
		return t("captions.assEffectsIgnored", { count: match[1] });
	}
	if ((match = /^Fell back to default subtitle styling for (\d+) cue\(s\) that referenced missing ASS styles\.$/.exec(detail))) {
		return t("captions.assMissingStyles", { count: match[1] });
	}
	if ((match = /^Ignored (\d+) non-dialogue ASS event\(s\)\.$/.exec(detail))) {
		return t("captions.assEventsSkipped", { count: match[1] });
	}
	if ((match = /^(.+) was not found\. Install it or set ([A-Z0-9_]+)(?: \(for example (.+)\))?\.$/.exec(detail))) {
		return match[3]
			? t("retrieval.toolMissingExample", { tool: match[1], setting: match[2], example: match[3] })
			: t("retrieval.toolMissing", { tool: match[1], setting: match[2] });
	}
	if ((match = /^FFmpeg on this computer has no (.+) encoder\. Install an FFmpeg build that includes it, then import again\.$/.exec(detail))) {
		return t("media.ffmpegNoEncoder", { encoder: match[1] });
	}
	if ((match = /^(FFmpeg|FFprobe) could not start on this computer \(exit code (-?\d+)\)\. Reinstall FFmpeg, or set (BOPENCUT_FFMPEG|BOPENCUT_FFPROBE) to a working copy\.$/.exec(detail))) {
		return t("media.ffmpegCannotStart", { tool: match[1], code: match[2], setting: match[3] });
	}
	if ((match = /^(yt-dlp|ffmpeg) failed: (.+)$/.exec(detail))) {
		return t("retrieval.toolFailed", { tool: match[1], detail: match[2] });
	}
	if ((match = /^yt-dlp did not read the cookies within (\d+) s\.$/.exec(detail))) {
		return t("accounts.checkTimeout", { seconds: match[1] });
	}
	if ((match = /^Could not download the link: (.+)$/i.exec(detail))) {
		return t("retrieval.downloadFailed", { detail: localizeErrorDetail(match[1], t) });
	}
	if ((match = /^The file of ([\s\S]+) is not stored with the project\.$/.exec(detail))) return t("lineUp.notStored", { name: match[1] });
	if ((match = /^ffmpeg could not read the sound: ([\s\S]+)$/.exec(detail))) return t("lineUp.unreadable", { detail: match[1] });
	if ((match = /^“([\s\S]+)” is already here\. Open it from the projects page, or delete it first to open this copy instead\.$/.exec(detail))) return t("projectFile.alreadyHere", { name: match[1] });
	if ((match = /^The project file is damaged: ([\s\S]+)\.$/.exec(detail))) return t("projectFile.damaged", { detail: match[1] });
	if ((match = /^(\S+) in the project file is damaged\.$/.exec(detail))) return t("projectFile.fileDamaged", { file: match[1] });
	if ((match = /^Project with id (.+) not found$/.exec(detail))) {
		return t("projects.idNotFound", { id: match[1] });
	}
	if ((match = /^Earlier changes of this project are not saved yet: (.+)$/.exec(detail))) {
		return t("projects.earlierChangesUnsaved", { detail: localizeErrorDetail(match[1], t) });
	}
	if ((match = /^Storage failed \((\d+)\): ([\s\S]*)$/.exec(detail))) {
		// The route answers {"error": "..."}: show the words, not the JSON around them.
		const said = storageError(match[2]);
		if (saysDiskFull(said)) return t("storage.diskFull");
		return t("storage.requestFailed", { status: match[1], detail: said });
	}
	if ((match = /^Failed to download audio: (.+)$/.exec(detail))) {
		return t("sounds.downloadFailed", { detail: match[1] });
	}
	if ((match = /^Cannot (undo|redo) the agent draft: a scene it changed no longer exists$/.exec(detail))) {
		return t("agentToast.historySceneGone", { action: t(match[1] === "undo" ? "shortcuts.action.undo" : "shortcuts.action.redo") });
	}
	if ((match = /^Cannot (undo|redo) the agent draft: (\d+) scenes it changed no longer exist$/.exec(detail))) {
		return t("agentToast.historyScenesGone", { action: t(match[1] === "undo" ? "shortcuts.action.undo" : "shortcuts.action.redo"), count: match[2] });
	}

	if ((match = /^Failed to save asset: (.+?): (.+)$/.exec(detail))) {
		return t("agentImport.assetFailed", { path: match[1], detail: localizeErrorDetail(match[2], t) });
	}
	if ((match = /^(.+) cannot be decoded in this browser\. Convert it to H\.264 MP4( or try importing it in Safari)?\.$/.exec(detail))) {
		const codec = match[1] === "The video codec" ? t("media.videoCodec") : match[1];
		return match[2]
			? t("media.codecUnsupportedSafari", { codec })
			: t("media.codecUnsupported", { codec });
	}
	if ((match = /^(.+) cannot be decoded in this browser\. Convert it to VP9 WebM with alpha to keep its transparency, or to H\.264 MP4 if it has none\.$/.exec(detail))) {
		return t("media.codecUnsupportedAlpha", { codec: match[1] === "The video codec" ? t("media.videoCodec") : match[1] });
	}
	if ((match = /^The LUT is damaged: line (\d+) cannot be read$/.exec(detail))) return t("media.lutLine", { line: match[1] });
	if ((match = /^The LUT is damaged: it has (\d+) colors instead of (\d+)$/.exec(detail))) return t("media.lutColors", { found: match[1], expected: match[2] });
	if ((match = /^A (1D|3D) LUT can have 2 to (\d+) steps per side, not (.+)$/.exec(detail))) return t("media.lutSteps", { kind: match[1], max: match[2], found: match[3] });
	if ((match = /^The video could not be converted: ([\s\S]+)$/.exec(detail))) return t("media.convertFailed", { detail: match[1] });
	if ((match = /^The video was not converted within (\d+(?:\.\d+)?) minutes$/.exec(detail))) return t("media.convertTimedOut", { minutes: match[1] });
	if ((match = /^Videos larger than (\d+) MB are not converted$/.exec(detail))) return t("media.convertTooLarge", { size: match[1] });
	if ((match = /^The converted video would be larger than (\d+) MB$/.exec(detail))) return t("media.convertOutputTooLarge", { size: match[1] });
	// A full disk on the editor's server (convert-disk), for videos and GIFs alike.
	if ((match = /^Not enough free disk space to convert this file: (\d+) MB needed, (\d+) MB free\. Free some space, then import again\.$/.exec(detail))) {
		return t("media.convertNoSpace", { needed: match[1], free: match[2] });
	}
	if ((match = /^The disk filled up while the file was converted(?: \((\d+) MB free\))?\. Free some space, then import again\.$/.exec(detail))) {
		return match[1] === undefined ? t("media.convertDiskFilledNoCount") : t("media.convertDiskFilled", { free: match[1] });
	}
	// A GIF export (export/gif-export-server).
	if (detail === "The editor's server could not be reached to make the GIF") return t("export.gifServerUnreachable");
	if (detail === "Not enough free disk space to make the GIF. Free some space, then export again.") return t("export.gifNoSpace");
	if (detail === "The disk filled up while the GIF was made. Free some space, then export again.") return t("export.gifDiskFilled");
	if (detail === "The video stopped arriving at the editor's server before the GIF was made. Export again.") return t("export.gifUploadStalled");
	if ((match = /^Videos larger than (\d+) MB are not made into a GIF$/.exec(detail))) return t("export.gifSourceTooLarge", { size: match[1] });
	if ((match = /^The GIF would be larger than (\d+) MB\. Choose a smaller width, a lower frame rate or a shorter timeline\.$/.exec(detail))) return t("export.gifTooLarge", { size: match[1] });
	if ((match = /^The GIF was not made within (\d+(?:\.\d+)?) minutes$/.exec(detail))) return t("export.gifTimedOut", { minutes: match[1] });
	if ((match = /^The GIF could not be made: ([\s\S]+)$/.exec(detail))) return t("export.gifFailed", { detail: match[1] });
	if ((match = /^The GIF could not be made \((\d+)\)$/.exec(detail))) return t("export.gifFailed", { detail: `HTTP ${match[1]}` });
	// The GIF route (gif-server), whose failures leave the GIF a still picture.
	if ((match = /^GIFs larger than (\d+(?:\.\d+)?) MB are not converted$/.exec(detail))) return t("media.gifTooLarge", { size: match[1] });
	if ((match = /^The GIF has too many pixels to convert \((\d+x\d+), (\d+) frames\)$/.exec(detail))) return t("media.gifTooManyPixels", { size: match[1], frames: match[2] });
	if ((match = /^The GIF would become a video larger than (\d+) MB$/.exec(detail))) return t("media.gifOutputTooLarge", { size: match[1] });
	if ((match = /^The GIF was not converted within (\d+(?:\.\d+)?) minutes$/.exec(detail))) return t("media.gifTimedOut", { minutes: match[1] });
	if ((match = /^Photos larger than (\d+(?:\.\d+)?) MB are not converted$/.exec(detail))) return t("media.photoTooLarge", { size: match[1] });
	if ((match = /^The photo was not converted within (\d+(?:\.\d+)?) minutes$/.exec(detail))) return t("media.photoDeadline", { minutes: match[1] });
	if ((match = /^The photo could not be converted: ([\s\S]+)$/.exec(detail))) return t("media.photoConvertFailed", { detail: match[1] });
	if ((match = /^The GIF could not be converted: ([\s\S]+)$/.exec(detail))) return t("media.gifConvertFailed", { detail: match[1] });

	if ((match = /^media no longer in the project: (.+); nothing was applied$/.exec(detail))) {
		return t("agentToast.mediaGone", { ids: match[1] });
	}
	if ((match = /^the draft is for project (.+), not the open one; nothing was applied$/.exec(detail))) {
		return t("agentToast.wrongProject", { id: match[1] });
	}
	// For the agent the reason names list_mixes; the person is told what happened.
	if (/^no scene .+ in this project \(list_mixes lists them\); nothing was applied$/.test(detail)) {
		return t("agentToast.sceneGone");
	}

	if ((match = /^Preview and export are unavailable\. Retry graphics initialization\.(?: ([\s\S]+))?$/.exec(detail))) {
		return [t("export.graphicsUnavailable"), match[1] ? localizeErrorDetail(match[1], t) : null].filter(Boolean).join(" ");
	}
	if ((match = /^The frame did not finish drawing in (\d+) s$/.exec(detail))) {
		return t("render.frameTookTooLong", { seconds: match[1] });
	}
	if ((match = /^Scene not found: (.+)$/.exec(detail))) {
		return t("timeline.sceneIdNotFound", { id: match[1] });
	}
	if ((match = /^Compound scene not found: (.+)$/.exec(detail))) {
		return t("timeline.compoundSceneIdNotFound", { id: match[1] });
	}
	// The movement of a hand-held camera, taken from a video (agent/held-measure.ts).
	if ((match = /^The camera of (.+) does not shake from [\d.]+ s to [\d.]+ s, so there is no movement to take\./.exec(detail))) return t("held.stands", { name: match[1] });
	if ((match = /^There is too little to follow in (.+): it is dark, blurred, or shows something plain\./.exec(detail))) return t("held.plain", { name: match[1] });
	if ((match = /^(.+) (?:has less than \d+ s after [\d.]+ s|has too few pictures there to measure \(\d+\)): give an earlier start, or a longer video\.$/.exec(detail))) return t("held.tooShort", { name: match[1] });
	if ((match = /^(.+) is a picture: a picture does not move\./.exec(detail))) return t("held.picture", { name: match[1] });
	if (detail.startsWith("This FFmpeg has no vid.stab, which measures how a camera moves.")) return t("held.noTool");

	if ((match = /^Compound clip cycle: scene (.+) would contain itself \(directly or through nested compound clips\)$/.exec(detail))) {
		return t("timeline.compoundCycle", { id: match[1] });
	}

	return detail;
}

export function getDraftRejectionDescription({
	error,
	stale,
	cleanupFailed,
}: {
	error: string;
	stale: boolean;
	cleanupFailed: boolean;
}, t: ReturnType<typeof createTranslator>): string {
	return [
		localizeErrorDetail(error, t),
		stale ? t("agentToast.retryDraft") : null,
		t("agentToast.draftDetails"),
		cleanupFailed ? t("agentToast.cleanupFailed") : null,
	].filter(Boolean).join(" ");
}
