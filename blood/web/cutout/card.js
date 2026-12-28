// The card for cutouts: what has to be fetched, one picture to look at, then the whole clip with how far it is. It is
// filled into an element of the page and gets all it does from outside: README.md, "The card".

const make = (tag, given = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), given);
	made.append(...inside);
	return made;
};
const megabytes = (bytes) => `${Math.max(1, Math.round(bytes / 1e6))} MB`;

/**
 * - `room`: `{ element, open(), small(), close(), progress(share) }`, the place of the card, as for speech/card.js.
 * - `cutouts`: a `Cutouts` (cutout.js).
 * - `post(name, fields)`: a step of the person, answers its values.
 * - `box(clip)`: the person wants to draw the box for this clip, or to move it. The card is closed by then.
 * - `say(english, indonesian)`, `note(text)`: a line of the page.
 *
 * `cut(got, goOn)` carries out an answer with `"needs":["mask"]`. It ends when the person closes the card or the clip is
 * cut out. `goOn()` says whether the same project is still open.
 */
export function cutoutCard({ room, cutouts, post, box, say, note }) {
	const title = make("h2", { id: "cutout-title" });
	const small = make("button", { type: "button", className: "signed small", textContent: "–" });
	const close = make("button", { type: "button", className: "signed close", textContent: "×" });
	const body = make("div", { className: "inside" });
	const foot = make("footer");
	// The frame of the card looks as the one for captions does: speech/card.css.
	const card = make("section", { className: "speech cutout" }, make("header", {}, title, small, close), body, foot);
	card.setAttribute("aria-labelledby", title.id);
	/** What closing the card stops. */
	let ends = () => {};

	// A key that is pressed here is not one for the timeline.
	card.addEventListener("keydown", (event) => event.stopPropagation());
	small.addEventListener("click", () => room.small());
	close.addEventListener("click", () => shut());

	function open(onEnd) {
		ends = onEnd;
		title.textContent = say("Cut out", "Potong latar");
		small.ariaLabel = say("Make it small", "Kecilkan");
		close.ariaLabel = say("Close", "Tutup");
		body.replaceChildren();
		foot.replaceChildren();
		if (card.parentNode !== room.element) room.element.replaceChildren(card);
		room.open();
	}

	function shut() {
		const end = ends;
		ends = () => {};
		end();
		room.progress(null);
		card.remove();
		room.close();
	}

	const button = (text, press, main = false) => {
		const made = make("button", { type: "button", className: main ? "go" : "", textContent: text });
		made.addEventListener("click", press);
		return made;
	};

	/** Shows `inside` with a button for each of `ways`, `[text, answer]`, the first one the main. Answers what was pressed, null when the card was closed. */
	const asks = (inside, ways) =>
		new Promise((done) => {
			open(() => done(null));
			body.append(...inside);
			const press = (answer) => () => {
				ends = () => {};
				foot.replaceChildren();
				done(answer);
			};
			foot.append(...ways.map(([text, answer], i) => button(text, press(answer), i === 0)));
		});

	const minutes = (seconds) =>
		seconds < 50 ? say("Less than a minute left", "Kurang dari semenit lagi") : say(`About ${Math.round(seconds / 60) || 1} min left`, `Sekitar ${Math.round(seconds / 60) || 1} menit lagi`);
	const long = (seconds) => (seconds < 50 ? say("Takes less than a minute", "Kurang dari semenit") : say(`Takes about ${Math.round(seconds / 60) || 1} min`, `Sekitar ${Math.round(seconds / 60) || 1} menit`));

	/** Shows how far it is while something runs. Answers what to call with each state. */
	function runs(got, stop) {
		open(stop);
		const line = make("p", { className: "line", textContent: say("Getting ready", "Bersiap") });
		line.setAttribute("role", "status");
		const bar = make("progress", { max: 1, value: 0, ariaLabel: say("Cutting out", "Memotong latar") });
		const time = make("p", { className: "quiet" });
		body.append(line, bar, time);
		foot.append(button(say("Stop", "Hentikan"), () => shut()));
		const lines = {
			model: (part) => say(`Fetching the cutout model: ${part}%`, `Mengunduh model potong latar: ${part}%`),
			start: () => (got.what === "people" ? say("The program for people is working", "Program pemotong orang sedang bekerja") : say("Starting", "Memulai")),
			find: (part) => say(`Looking for characters: ${part}%`, `Mencari karakter: ${part}%`),
			follow: (part) => say(`Following it: ${part}%`, `Mengikutinya: ${part}%`),
			cut: (part) => say(`Cutting out: ${part}%`, `Memotong latar: ${part}%`),
			keep: () => say("Saving", "Menyimpan"),
		};
		return ({ stage, share = 0, left }) => {
			bar.value = share;
			room.progress(share);
			line.textContent = lines[stage](Math.floor(share * 100));
			time.textContent = left > 0 ? minutes(left) : "";
		};
	}

	/** The picture that a person looks at before the rest. Answers what they pressed. */
	async function shown(got, { picture, about }) {
		const address = URL.createObjectURL(picture);
		const seen = make("img", { src: address, alt: say("What stays of the picture", "Yang tersisa dari gambarnya") });
		const [isPicture, isBox] = [got.kind === "image", got.what === "box"];
		try {
			return await asks(
				[seen, make("p", { className: "quiet", textContent: about > 0 ? long(about) : "" })],
				[
					[isPicture ? say("Use it", "Pakai") : say("Cut out the whole clip", "Potong seluruh klip"), "cut"],
					[isBox ? say("Move the box", "Geser kotaknya") : say("Draw a box", "Gambar kotak"), "box"],
				],
			);
		} finally {
			URL.revokeObjectURL(address);
		}
	}

	/** Nothing is fetched before this press, and it says how much comes and from where. */
	async function mayFetch(got) {
		const { bytes, ready, site } = await cutouts.wanted(got);
		if (ready) return true;
		const about = make("p", { textContent: say("The cutout model is fetched once. After that everything runs on this computer.", "Model potong latar diunduh sekali. Setelah itu semuanya jalan di komputer ini.") });
		return asks([about], [[say(`Fetch ${megabytes(bytes)} from ${site}`, `Unduh ${megabytes(bytes)} dari ${site}`), true]]);
	}

	/** The person goes on to the box: the card makes room for it. */
	async function toBox(got) {
		shut();
		await box(got.clip);
	}

	async function cut(got, goOn = () => true) {
		for (;;) {
			let run = null;
			try {
				// Where it can't run nothing is fetched either.
				const why = got.what === "people" ? null : await cutouts.can();
				if (why) {
					await asks([alert(say(why.english, why.indonesian))], []);
					return;
				}
				if (!(await mayFetch(got))) return;
				let isOver = false;
				let tell = () => {};
				run = cutouts.begin(got, { told: (state) => tell(state) });
				const stop = () => {
					isOver = true;
					run.stop();
				};
				tell = runs(got, stop);
				const seen = await run.look();
				room.progress(null);
				const answer = await shown(got, seen);
				if (answer !== "cut") {
					run.stop();
					if (answer === "box") await toBox(got);
					return;
				}
				tell = runs(got, stop);
				const mask = await run.cut();
				if (isOver) return;
				ends = () => {};
				// Another project is open by now.
				if (goOn()) {
					const { v: _v, do: name, mode: _mode, ...fields } = got.send;
					await post(name, { ...fields, mask });
					note(say("Cut out. Put anything on the track below to have it behind.", "Latarnya sudah dipotong. Taruh apa saja di track bawahnya."));
				}
				return shut();
			} catch (error) {
				run?.stop();
				if (error.code === "stopped") return;
				room.progress(null);
				const again = [say("Try again", "Coba lagi"), "again"];
				const drawn = [got.what === "box" ? say("Move the box", "Geser kotaknya") : say("Draw a box", "Gambar kotak"), "box"];
				const answer = await asks([alert(error.message)], error.code === "nothing" ? [drawn] : [again]);
				if (answer === "box") return toBox(got);
				if (answer !== "again") return;
			}
		}
	}

	function alert(text) {
		const why = make("p", { textContent: text });
		why.setAttribute("role", "alert");
		return why;
	}

	return { cut, element: card };
}
