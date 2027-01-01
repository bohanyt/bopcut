/** Fails when the words of a button are hardly lighter or darker than the button itself. Its colours may still be changing. */
export async function readable(button, what) {
	await button.page().waitForTimeout(300);
	const [ink, ground] = await button.evaluate((one) => {
		const { color, backgroundColor } = getComputedStyle(one);
		const pen = new OffscreenCanvas(1, 1).getContext("2d");
		return [color, backgroundColor].map((fill) => {
			pen.clearRect(0, 0, 1, 1);
			pen.fillStyle = fill;
			pen.fillRect(0, 0, 1, 1);
			const [red, green, blue, there] = pen.getImageData(0, 0, 1, 1).data;
			return ((0.3 * red + 0.6 * green + 0.1 * blue) * there) / 255;
		});
	});
	if (Math.abs(ink - ground) < 100) throw Error(`${what}: ink of ${Math.round(ink)} on ${Math.round(ground)}`);
}
