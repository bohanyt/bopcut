// Opens a picture, video or sound the user dropped.
import { cover, media, smallPicture } from "./media.js";

const MOST_PICTURES = 12;
/** A picture stays on the timeline this long, in milliseconds. */
const PICTURE_LENGTH = 3000;
const LOAD_TIMEOUT = 4000;
/** How long to wait for a frame that may never be announced, because it is on the screen already. */
const FRAME_TIMEOUT = 300;

/** Answers the `info` of the file, or throws an Error whose text the user may read. */
export async function openFile(file) {
	if (file.type.startsWith("image/")) return openPicture(file);
	if (/^(video|audio)\//.test(file.type)) return openVideo(file);
	throw Error("this kind of file is not supported");
}

async function openPicture(file) {
	const bitmap = await createImageBitmap(file).catch(() => {
		throw Error("the browser can’t read it");
	});
	const paint = (ink, w, h) =>
		cover(ink, w, h, bitmap, bitmap.width, bitmap.height);
	return media.add(file.name, PICTURE_LENGTH, [smallPicture(paint)], { paint });
}

async function openVideo(file) {
	const video = document.createElement("video");
	const url = URL.createObjectURL(file);
	try {
		video.playsInline = true;
		video.preload = "auto";
		const loaded = when(video, "loadeddata");
		video.src = url;
		await loaded;
		const length = await lengthOf(video);
		const small = await filmStrip(video, length);
		return media.add(file.name, length * 1000, small, { video });
	} catch (error) {
		video.removeAttribute("src");
		URL.revokeObjectURL(url);
		throw error;
	}
}

/** A recording made in a browser does not say how long it is until you go past its end. */
async function lengthOf(video) {
	if (!Number.isFinite(video.duration)) await seek(video, 1e9);
	const length = Number.isFinite(video.duration)
		? video.duration
		: video.currentTime;
	if (!(length > 0)) throw Error("it has no length");
	return length;
}

async function filmStrip(video, length) {
	const { videoWidth, videoHeight } = video;
	if (!videoWidth) return [];
	const count = Math.min(MOST_PICTURES, Math.max(1, Math.round(length)));
	const small = [];
	for (let i = 0; i < count; i++) {
		await showFrame(video, ((i + 0.5) * length) / count);
		small.push(
			smallPicture((ink, w, h) =>
				cover(ink, w, h, video, videoWidth, videoHeight),
			),
		);
	}
	return small;
}

/**
 * Goes to a time and waits until its frame can be drawn. `seeked` alone is not enough: it can come
 * before the frame does, and then the picture stays empty.
 */
async function showFrame(video, seconds) {
	const shown = frameAt(video, seconds);
	await seek(video, seconds);
	const tooLong = new Promise((done) => setTimeout(done, FRAME_TIMEOUT));
	await Promise.race([shown, tooLong]);
}

/** Asked before the seek, as the frame can also come before `seeked`. */
function frameAt(video, seconds) {
	return new Promise((done) => {
		if (!video.requestVideoFrameCallback) return;
		const look = () =>
			video.requestVideoFrameCallback((_, { mediaTime }) => {
				const early = video.seeking && Math.abs(mediaTime - seconds) > 0.1;
				if (early) look();
				else done();
			});
		look();
	});
}

async function seek(video, seconds) {
	const arrived = when(video, "seeked");
	video.currentTime = seconds;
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
			() => end(fail, Error("it took too long to open")),
			LOAD_TIMEOUT,
		);
		target.addEventListener(name, () => end(done), { signal });
		target.addEventListener(
			"error",
			() => end(fail, Error("the browser can’t play it")),
			{ signal },
		);
	});
}
