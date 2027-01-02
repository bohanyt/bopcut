// Gets single frames out of videos and pictures, with one hidden video at a time.
import { middleOf } from "./sources/lottie.js";
import { say } from "./words.js";

const LOAD_TIMEOUT = 8000;
/** How long to wait for a frame that may never be announced, because it is on the screen already. */
const FRAME_TIMEOUT = 300;
/** And how long when no other frame came at all: a slow computer may still show the one before. */
const LATE = 2000;
/** The hidden video goes when nobody needed it for this long, in milliseconds. */
const REST = 3000;

let video = null;
let timer = 0;
/** The end of the last one that asked: two at once would each move the one video to their own moment. */
let last = Promise.resolve();

/**
 * Calls `use(paint)`, where `paint(ink, width, height)` fills a box with the file at that moment. `most` is the largest box that
 * is filled, `[width, height]`: then the browser makes a large video small beside the page, which stood still for it before.
 */
export function withFrame(file, seconds, use, most = null) {
	const mine = last.then(() => frameOf(file, seconds, use, most));
	last = mine.catch(() => {});
	return mine;
}

async function frameOf({ what, url, paint }, seconds, use, most) {
	if (paint) return use((ink, w, h) => paint(ink, w, h, seconds));
	if (what === "image") {
		const bitmap = await openPicture(url);
		const { width, height } = bitmap;
		const answer = use((ink, w, h) => cover(ink, w, h, bitmap, width, height));
		// A large photo takes hundreds of megabytes.
		bitmap.close();
		return answer;
	}
	clearTimeout(timer);
	if (video?.src !== new URL(url, location.href).href) {
		release();
		video = await openVideo(url);
	}
	const shown = video;
	timer = setTimeout(release, REST);
	if (!shown.videoWidth) throw Error("it has no picture");
	await showFrame(shown, seconds);
	const { videoWidth, videoHeight } = shown;
	const small = most && (await smallOf(shown, most));
	if (small) {
		const answer = use(Object.assign((ink, w, h) => cover(ink, w, h, small, small.width, small.height), { isSmall: true }));
		small.close();
		return answer;
	}
	return use((ink, w, h) => cover(ink, w, h, shown, videoWidth, videoHeight));
}

/** What a video shows, still twice as large as it has to be for a box, so that it can be made smaller evenly. Null when it is no larger, or the browser can't. */
async function smallOf(shown, [width, height]) {
	const { videoWidth, videoHeight } = shown;
	const share = 2 * Math.max(width / videoWidth, height / videoHeight);
	if (share > 0.6) return null;
	const size = { resizeWidth: Math.round(videoWidth * share), resizeHeight: Math.round(videoHeight * share), resizeQuality: "medium" };
	return createImageBitmap(shown, size).catch(() => null);
}

function release() {
	video?.removeAttribute("src");
	video?.load();
	video = null;
}

async function openPicture(url) {
	const response = await fetch(url);
	const blob = await response.blob();
	try {
		return (await middleOf(blob)) ?? (await createImageBitmap(blob));
	} catch {
		throw Error("the browser can’t read it");
	}
}

export async function openVideo(url) {
	const opened = document.createElement("video");
	opened.muted = true;
	opened.playsInline = true;
	opened.preload = "auto";
	const loaded = when(opened, "loadeddata");
	opened.src = url;
	await loaded;
	return opened;
}

/** A recording made in a browser does not say how long it is until you go past its end. */
export async function lengthOf(opened) {
	if (!Number.isFinite(opened.duration)) await seek(opened, 1e9);
	const length = Number.isFinite(opened.duration)
		? opened.duration
		: opened.currentTime;
	if (!(length > 0)) throw Error(say("it has no length", "panjangnya tidak diketahui"));
	return length;
}

/**
 * Goes to a time and waits until its frame can be drawn. `seeked` alone is not enough: it can come
 * before the frame does, and then the picture stays empty.
 */
export async function showFrame(opened, seconds) {
	if (Math.abs(opened.currentTime - seconds) < 0.001) return;
	const before = said.get(opened);
	let isHere = !opened.requestVideoFrameCallback;
	const shown = frameAt(opened, seconds).then(() => (isHere = true));
	await seek(opened, seconds);
	const long = (time) => new Promise((done) => setTimeout(done, time));
	await Promise.race([shown, long(FRAME_TIMEOUT)]);
	// Another frame than before is the right one, also where each stays for seconds.
	for (const end = performance.now() + LATE; !isHere && said.get(opened) === before && performance.now() < end; ) await Promise.race([shown, long(50)]);
}

/** The time of the frame that a video said last that it shows. */
const said = new WeakMap();

/** Asked before the seek, as the frame can also come before `seeked`. After it an older one can still come first. */
function frameAt(opened, seconds) {
	return new Promise((done) => {
		if (!opened.requestVideoFrameCallback) return;
		const look = () =>
			opened.requestVideoFrameCallback((_, { mediaTime }) => {
				said.set(opened, mediaTime);
				if (Math.abs(mediaTime - seconds) > 0.1) look();
				else done();
			});
		look();
	});
}

async function seek(opened, seconds) {
	const arrived = when(opened, "seeked");
	opened.currentTime = seconds;
	await arrived;
}

function when(target, name) {
	return new Promise((done, fail) => {
		const stop = new AbortController();
		const { signal } = stop;
		const end = (finish, value) => {
			clearTimeout(timer);
			stop.abort();
			finish(value);
		};
		const timer = setTimeout(
			() => end(fail, Error(say("it took too long to open", "terlalu lama dibuka"))),
			LOAD_TIMEOUT,
		);
		target.addEventListener(name, () => end(done), { signal });
		target.addEventListener(
			"error",
			() => end(fail, Error(say("the browser can’t play it", "browser tidak bisa memutarnya"))),
			{ signal },
		);
	});
}

/** Draws a picture so that it fills the whole box, and cuts what sticks out. */
function cover(ink, w, h, source, sourceW, sourceH) {
	const scale = Math.max(w / sourceW, h / sourceH);
	const wide = sourceW * scale;
	const high = sourceH * scale;
	ink.drawImage(source, (w - wide) / 2, (h - high) / 2, wide, high);
}
