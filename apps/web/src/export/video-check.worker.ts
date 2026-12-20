import { ALL_FORMATS, AudioSampleSink, BlobSource, Input, VideoSampleSink, type InputAudioTrack, type InputVideoTrack } from "mediabunny";
import { blackStretches, isDarkFrame, LOOK_HEIGHT, LOOK_WIDTH, silentStretches, type VideoCheckReply } from "./video-check";

const reply = (message: VideoCheckReply) => self.postMessage(message);

/** The stretches of black picture, reading each frame small and letting it go. */
async function lookAt(track: InputVideoTrack, onTime: (seconds: number) => void) {
	const canvas = new OffscreenCanvas(LOOK_WIDTH, LOOK_HEIGHT);
	const context = canvas.getContext("2d", { alpha: false });
	if (!context) throw new Error("No canvas to look at the frames with");
	const black = blackStretches();
	for await (const frame of new VideoSampleSink(track).samples()) {
		try {
			frame.draw(context, 0, 0, LOOK_WIDTH, LOOK_HEIGHT);
			const end = frame.timestamp + frame.duration;
			black.add(Math.max(0, frame.timestamp), end, isDarkFrame(context.getImageData(0, 0, LOOK_WIDTH, LOOK_HEIGHT).data));
			onTime(end);
		} finally {
			frame.close();
		}
	}
	return black.done();
}

/** The stretches without sound. */
async function listenTo(track: InputAudioTrack, duration: number, onTime: (seconds: number) => void) {
	const silent = silentStretches();
	for await (const sample of new AudioSampleSink(track).samples()) {
		try {
			const planes = Array.from({ length: sample.numberOfChannels }, (_, planeIndex) => {
				const plane = new Float32Array(sample.numberOfFrames);
				sample.copyTo(plane, { planeIndex, format: "f32-planar" });
				return plane;
			});
			silent.add(planes, sample.timestamp, sample.sampleRate);
			onTime(sample.timestamp + sample.duration);
		} finally {
			sample.close();
		}
	}
	return silent.done(duration);
}

/** Looks through a finished video for `checkVideo`: its picture and its sound at the same time. */
self.onmessage = async ({ data }: MessageEvent<{ file: Blob; sound: boolean }>) => {
	const input = new Input({ source: new BlobSource(data.file), formats: ALL_FORMATS });
	try {
		const video = await input.getPrimaryVideoTrack();
		if (!video || !(await video.canDecode())) throw new Error("This browser cannot decode the video");
		const duration = await input.computeDuration();
		const audio = data.sound ? await input.getPrimaryAudioTrack() : null;
		const heard = !audio || await audio.canDecode();
		// How far both have got; a message for each percent.
		const reached = { picture: 0, sound: audio && heard ? 0 : duration };
		let percent = 0;
		const report = () => {
			const next = Math.floor((Math.min(reached.picture, reached.sound) / duration) * 100);
			if (next > percent) reply({ type: "progress", fraction: Math.min(1, (percent = next) / 100) });
		};
		const [black, silent] = await Promise.all([
			lookAt(video, (seconds) => { reached.picture = seconds; report(); }),
			!data.sound || !heard ? []
				: audio ? listenTo(audio, duration, (seconds) => { reached.sound = seconds; report(); })
				// Made with sound, yet the file has none: all of it is silent.
				: silentStretches().done(duration),
		]);
		reply({ type: "done", check: { findings: [...black, ...silent].sort((a, b) => a.at - b.at), heard } });
	} catch (error) {
		reply({ type: "error", message: error instanceof Error ? error.message : String(error) });
	} finally {
		input.dispose();
	}
};
