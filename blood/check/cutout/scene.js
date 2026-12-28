// Made-up pictures for the cutouts: a drawn character, a second one, and a cup, in front of a busy room. Whatever is
// painted alone on an empty canvas is the right mask to compare with.

/** Numbers that look random and are always the same. */
function dice(seed) {
	let now = seed;
	return () => (now = (now * 16807) % 2147483647) / 2147483647;
}

/** The room behind: shelves with books, a window and a lamp. `w` by `h`. */
export function room(ink, w, h) {
	const roll = dice(11);
	const wall = ink.createLinearGradient(0, 0, w, h);
	wall.addColorStop(0, "#6f7f74");
	wall.addColorStop(1, "#a49a86");
	ink.fillStyle = wall;
	ink.fillRect(0, 0, w, h);
	for (let row = 0; row < 3; row++) {
		const y = h * (0.12 + row * 0.27);
		for (let x = w * 0.02; x < w * 0.98; ) {
			const wide = w * (0.012 + 0.016 * roll());
			const high = h * (0.13 + 0.07 * roll());
			ink.fillStyle = `hsl(${Math.round(20 + 130 * roll())} ${Math.round(18 + 22 * roll())}% ${Math.round(28 + 32 * roll())}%)`;
			ink.fillRect(x, y + h * 0.2 - high, wide * 0.92, high);
			x += wide;
		}
		ink.fillStyle = "#4b3a2c";
		ink.fillRect(0, y + h * 0.2, w, h * 0.02);
	}
	ink.fillStyle = "#7b5d42";
	ink.fillRect(0, h * 0.9, w, h * 0.1);
}

/** A character drawn as in a cartoon, as high as `high`, its feet at `x`, `y`. `look` has the colours. */
export function character(ink, x, y, high, { hair = "#f2a5c8", dark = "#c96f9c", eyes = "#3b7bd6", cloth = "#30407c", tilt = 0 } = {}) {
	const u = high / 100;
	ink.save();
	ink.translate(x, y);
	ink.rotate(tilt);
	ink.scale(u, u);
	ink.lineWidth = 0.8;
	ink.lineJoin = "round";
	ink.strokeStyle = "#2a1a2a";
	const shape = (fill, ...points) => {
		ink.beginPath();
		ink.moveTo(points[0], points[1]);
		for (let i = 2; i < points.length; i += 4) ink.quadraticCurveTo(points[i], points[i + 1], points[i + 2], points[i + 3]);
		ink.closePath();
		ink.fillStyle = fill;
		ink.fill();
		ink.stroke();
	};
	const round = (fill, cx, cy, rx, ry, line = true) => {
		ink.beginPath();
		ink.ellipse(cx, cy, rx, ry, 0, 0, 2 * Math.PI);
		ink.fillStyle = fill;
		ink.fill();
		if (line) ink.stroke();
	};
	// Long hair behind the body.
	shape(dark, -17, -80, -27, -50, -21, -28, -10, -34, 0, -34, 10, -34, 21, -28, 27, -50, 17, -80, 0, -104, -17, -80);
	// Legs, a skirt, a blouse and arms.
	for (const side of [-1, 1]) {
		shape("#ffe3d3", side * 2, -26, side * 2.5, -12, side * 3, -4, side * 5.5, -4, side * 8, -4, side * 8.5, -14, side * 8.5, -26);
		shape("#3a2a3a", side * 2.4, -5, side * 2, 0, side * 6, 0, side * 10, 0, side * 8.6, -5);
		shape("#ffffff", side * 8, -51, side * 15, -46, side * 16.5, -33, side * 14.5, -29, side * 12, -31, side * 11, -40, side * 7, -43);
		round("#ffe3d3", side * 14.2, -29.5, 2.4, 2.6);
	}
	shape(cloth, -9, -36, -13, -28, -16, -20, 0, -16, 16, -20, 13, -28, 9, -36, 0, -34, -9, -36);
	shape("#ffffff", -9, -52, -10, -44, -9, -35, 0, -33, 9, -35, 10, -44, 9, -52, 0, -55, -9, -52);
	shape("#d8465a", 0, -48, -6, -52, -6, -45, -3, -46, 0, -48, 3, -46, 6, -45, 6, -52, 0, -48);
	// The head, large, with large eyes.
	shape("#ffe9dc", -15, -76, -16, -62, -6, -56, 0, -53, 6, -56, 16, -62, 15, -76, 0, -96, -15, -76);
	for (const side of [-1, 1]) {
		round("#ffffff", side * 6.6, -68, 3.6, 4.8);
		round(eyes, side * 6.4, -67.4, 2.7, 4, false);
		round("#101828", side * 6.4, -67, 1.4, 2.4, false);
		round("#ffffff", side * 6.4 - 1, -69.4, 1, 1.2, false);
		round("#ffb9b4", side * 9.4, -61.6, 2, 1, false);
		ink.beginPath();
		ink.moveTo(side * 3.4, -72.4);
		ink.quadraticCurveTo(side * 7, -75, side * 10.4, -71.6);
		ink.lineWidth = 1.2;
		ink.stroke();
		ink.lineWidth = 0.8;
	}
	ink.beginPath();
	ink.moveTo(-2, -59.6);
	ink.quadraticCurveTo(0, -58, 2, -59.6);
	ink.stroke();
	// The fringe, and a lock at each side.
	shape(hair, -17, -72, -20, -92, 0, -98, 20, -92, 17, -72, 14, -80, 11, -79, 9, -74, 7, -81, 2, -74, 0, -82, -4, -74, -7, -81, -10, -74, -12, -80, -14, -78, -17, -72);
	shape(hair, -16.5, -78, -20, -62, -17, -50, -14, -56, -14, -74);
	shape(hair, 16.5, -78, 20, -62, 17, -50, 14, -56, 14, -74);
	ink.restore();
}

/** A blue cup with a handle, `high` high, its foot at `x`, `y`. Nobody drew it as a character. */
export function cup(ink, x, y, high) {
	ink.save();
	ink.translate(x, y);
	ink.scale(high / 100, high / 100);
	ink.strokeStyle = "#1c5fb4";
	ink.lineWidth = 12;
	ink.beginPath();
	ink.ellipse(42, -50, 22, 26, 0, -Math.PI / 2, Math.PI / 2);
	ink.stroke();
	const side = ink.createLinearGradient(-45, 0, 45, 0);
	side.addColorStop(0, "#2e7fe0");
	side.addColorStop(0.4, "#63a8f5");
	side.addColorStop(1, "#1c5fb4");
	ink.fillStyle = side;
	ink.beginPath();
	ink.moveTo(-45, -92);
	ink.lineTo(-38, -4);
	ink.quadraticCurveTo(0, 6, 38, -4);
	ink.lineTo(45, -92);
	ink.closePath();
	ink.fill();
	ink.beginPath();
	ink.ellipse(0, -92, 45, 9, 0, 0, 2 * Math.PI);
	ink.fillStyle = "#17477f";
	ink.fill();
	ink.restore();
}

const OTHER = { hair: "#7bd0b6", dark: "#3f977c", eyes: "#b4632a", cloth: "#7a2f3e" };

/** A white ball: a program that finds people is played by one that says "white is it". */
function ball(ink, x, y, r) {
	ink.fillStyle = "#fff";
	ink.beginPath();
	ink.arc(x, y, r, 0, 2 * Math.PI);
	ink.fill();
}

/** Each scene paints what stays (`thing`) and what else stands there (`others`) at a second. All of 640 by 360. */
export const scenes = {
	one: {
		thing: (ink, w, h, t) => character(ink, w * (0.35 + 0.22 * t), h * 0.96, h * 0.86, { tilt: 0.12 * Math.sin(3 * t) }),
	},
	two: {
		thing: (ink, w, h, t) => character(ink, w * (0.28 + 0.1 * t), h * 0.96, h * 0.8, { tilt: 0.08 * Math.sin(4 * t) }),
		others: (ink, w, h, t) => character(ink, w * (0.76 - 0.06 * t), h * 0.96, h * 0.84, { ...OTHER, tilt: -0.08 * Math.sin(3 * t) }),
	},
	ball: {
		behind: "#000",
		thing: (ink, w, h, t) => ball(ink, w * (0.2 + 0.8 * t), h * (0.5 - 0.3 * t), h * 0.2),
	},
	cup: {
		thing: (ink, w, h, t) => cup(ink, w * (0.3 + 0.3 * t), h * (0.78 - 0.12 * t), h * 0.4),
	},
};
