import { editByTouch, PHONES } from "./phone.mjs";

export const seconds = 200;

/** The same short film as in `phone`, with a preview that is drawn, up to the export window. */
export default async function (page, check) {
	for (const { size, lang, as } of PHONES) {
		const phone = await page.another({ project: null, hand: size, lang, sharpness: 2, film: true });
		try {
			await editByTouch(phone, (what, run) => check(`${as}: ${what}`, run), as, true);
			await check(`${as}: no errors in the page`, () => phone.noErrors());
		} finally {
			await phone.close();
		}
	}
}
