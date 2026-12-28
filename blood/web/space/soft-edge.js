// A soft edge in a model's own colours: its picture is drawn under itself at places on rings around it, so each side
// looks a little larger and its corners are round.

/** Draws `picture` with an edge of `radius` pixels; without one below half a pixel. */
export function softened(ink, picture, radius) {
	if (radius >= 0.5) {
		const rings = Math.max(1, Math.ceil(radius / 1.5));
		for (let ring = rings; ring > 0; ring--) {
			const far = (radius * ring) / rings;
			const steps = Math.max(8, Math.ceil((2 * Math.PI * far) / 1.5));
			for (let i = 0; i < steps; i++) {
				const angle = (2 * Math.PI * i) / steps;
				ink.drawImage(picture, far * Math.cos(angle), far * Math.sin(angle));
			}
		}
	}
	ink.drawImage(picture, 0, 0);
}
