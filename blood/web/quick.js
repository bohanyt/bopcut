// Steps that go around the host. In every frame the host moves the HTML button of every control,
// for screen readers and the keyboard. With 200 clips in view that is most of the cost of a frame,
// and the pointer never uses those buttons. So scrolling and playing draw their frames here, and the
// host gets its next frame as soon as that rests.
import { hostFrame, ready, stepAlone, tell, wake } from "./bridge.js";
import { redraw } from "./draw/renderer.js";
import { positionIn } from "./pointer.js";
import { EV, ROLE } from "./ui/abi.js";

/** The buttons follow this long after the last movement, in milliseconds. */
const REST = 100;
/** During a long movement they follow this often. */
const LONGEST = 500;
/** What a browser means by a line and a page of scrolling, in points. As in ui/host.js. */
const LINE = 24;
/** The points of a wheel for one step of the zoom, and those of a touchpad, whose moves are smaller than `SMALL`. */
const NOTCH = 50;
const PAD = 12;
const SMALL = 40;

let timer = 0;
let animation = 0;
let isQuick = false;
/** Whether the frame that is told of now was one of these, and the host still gets its own. */
export const goesQuick = () => isQuick;

/** As `send` in bridge.js, for news that comes with every frame. */
export function sendQuick(news) {
	if (tell(news)) quickStep();
}

/** A key that is held: its first press goes through the host, what it does again and again comes here. */
export const keyQuick = (mods, code) => quickStep(EV.key, mods, code, 0);

export function scrollQuick(surface) {
	let last = "";
	/** What the wheel went with Ctrl held that is no whole step of the zoom yet. */
	let rest = 0;
	const scroll = (event) => {
		if (!ready()) return;
		if (event.ctrlKey || event.metaKey) {
			// Else the browser makes the whole page larger.
			event.preventDefault();
			const turned = event.deltaY * [1, LINE, surface.clientHeight][event.deltaMode];
			rest -= turned / (Math.abs(turned) < SMALL ? PAD : NOTCH);
			const steps = Math.trunc(rest);
			rest -= steps;
			if (steps) sendQuick({ kind: "zoom", steps, x: positionIn(surface, event)[0] });
			return;
		}
		event.preventDefault();
		const unit = [1, LINE, surface.clientHeight][event.deltaMode];
		// The wire has sixteenths of a point, and says how the content moves, not the view.
		const [dx, dy] = [event.deltaX, event.deltaY].map((delta) =>
			Math.round(-delta * unit * 16),
		);
		if (!dx && !dy) return;
		const point = positionIn(surface, event).map((v) => Math.round(v * 16));
		if (String(point) !== last) stepAlone(EV.move, 0, ...point);
		last = String(point);
		quickStep(EV.scroll, 0, dx, dy);
	};
	surface.addEventListener("wheel", scroll, { capture: true, passive: false });
	// The interface forgets the pointer when it leaves, also for a part the page laid out.
	for (const kind of ["pointermove", "pointerleave"])
		surface.addEventListener(kind, () => {
			last = "";
		});
}

function quickStep(...event) {
	if (!ready()) return;
	const { frame, time } = hostFrame();
	isQuick = true;
	const next = stepAlone(...event);
	// Who listens hears of it in a microtask.
	queueMicrotask(() => (isQuick = false));
	if (!next) return;
	next.pointerFocus = frame.pointerFocus;
	// While it scrolls, nearly everything moves: looking for what stayed is wasted there.
	redraw(next, event[0] === EV.scroll);
	clearTimeout(timer);
	cancelAnimationFrame(animation);
	if (needsHost(next, frame) || performance.now() - time > LONGEST) {
		wake();
		return;
	}
	timer = setTimeout(wake, REST);
	// A colour that fades, for example of the clip under the pointer.
	if (next.wakeup.kind === "now")
		animation = requestAnimationFrame(() => quickStep());
}

/** Focus and text fields are really used through HTML, so they never lag. */
function needsHost(next, last) {
	return (
		next.focus !== last.focus ||
		next.modal !== last.modal ||
		fields(next.controls) !== fields(last.controls)
	);
}

const fields = (controls) =>
	controls
		.filter((control) => control.role === ROLE.textField)
		.map(({ id, name, value, flags, rect }) =>
			[id, name, value, flags, rect].join("|"),
		)
		.join("\n");
