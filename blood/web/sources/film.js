// A project as a film: what shows and sounds at a moment. It needs the module of `reel` and nothing else, no page and no
// graphics card.

/** A second, in the ticks of the timeline. */
const SECOND = 120000;

/**
 * A film from the text of a project, through the module of `reel/core.blood`. `files` is the list `media_core`
 * takes: `{ id, width, height, moves, model, silent }`. `scene` is its id; else the main one.
 */
export function openFilm(wasm, text, { scene = null, files = [] } = {}) {
	const encoder = new TextEncoder();
	/** Hands bytes to the module for one call. */
	const handed = (bytes, call) => {
		const at = wasm.blood_alloc(Math.max(1, bytes.length), 16) >>> 0;
		if (!at) throw Error("The module has no memory left.");
		new Uint8Array(wasm.memory.buffer, at, bytes.length).set(bytes);
		try {
			return call(at, bytes.length);
		} finally {
			wasm.blood_free(at, Math.max(1, bytes.length));
		}
	};
	let handle = 0n;
	let sceneAt = 0;
	let sceneSize = 0;
	const drop = () => {
		if (handle) wasm.close_core(handle);
		if (sceneAt) wasm.blood_free(sceneAt, sceneSize);
		handle = 0n;
		sceneAt = 0;
	};
	const film = {
		wasm,
		/** Another number whenever the module counts from the start again. */
		made: 0,
		width: 0,
		height: 0,
		fps: 30,
		seconds: 0,
		/** The clips of the scene as the project has them, the highest track first. */
		clips: [],
		/** Another text of the project, or another of its scenes. */
		open(text, wanted = scene) {
			const project = JSON.parse(text);
			const shown = project.scenes.find((one) => (wanted ? one.id === wanted : one.isMain)) ?? (wanted ? null : project.scenes[0]);
			if (!shown) throw Error("The project has no such scene.");
			const next = handed(encoder.encode(text), wasm.open_core);
			if (!next) throw Error("This project cannot be read.");
			drop();
			handle = next;
			scene = wanted;
			const id = encoder.encode(shown.id);
			sceneSize = id.length;
			sceneAt = wasm.blood_alloc(sceneSize, 16) >>> 0;
			new Uint8Array(wasm.memory.buffer, sceneAt, sceneSize).set(id);
			film.made++;
			const { canvasSize, fps } = project.settings;
			[film.width, film.height] = [canvasSize.width, canvasSize.height];
			film.fps = typeof fps === "number" ? fps : fps.numerator / fps.denominator;
			const { overlay = [], main, audio = [] } = shown.tracks;
			film.clips = [...overlay, main, ...audio].flatMap((track) => track?.elements ?? []);
			const end = film.clips.reduce((last, clip) => Math.max(last, clip.startTime + clip.duration), 0);
			film.seconds = end / SECOND;
			film.files(files);
		},
		/** The files of the project, after one came or changed. */
		files(list) {
			files = list;
			if (!handed(encoder.encode(JSON.stringify(list)), (at, size) => wasm.media_core(handle, at, size))) throw Error("The list of files cannot be read.");
		},
		frame: (ticks, at, cells) => wasm.frame_core(handle, sceneAt, sceneSize, ticks, at, cells),
		sounds: (from, to, at, cells) => wasm.sounds_core(handle, sceneAt, sceneSize, from, to, at, cells),
		again: () => wasm.again_core?.(handle),
		close: drop,
	};
	film.open(text);
	return film;
}
