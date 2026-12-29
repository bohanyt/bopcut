// The sentences about the projects of this browser that both the editor and the first page say.
import { say } from "../words.js";

/** Where the projects are, and what takes them away. */
export async function whereTheyAre() {
	const isLasting = await navigator.storage?.persisted?.().catch(() => false);
	const only = say("Your projects are only in this browser, on this device. Clearing the browser's data deletes them.", "Proyekmu cuma ada di browser ini, di perangkat ini. Kalau data browser dihapus, proyeknya ikut terhapus.");
	// The browser did not promise to keep them.
	return isLasting ? only : `${only} ${say("It may also delete them when the disk is full.", "Browser juga bisa menghapusnya kalau disk penuh.")}`;
}

/** The projects of the store as a list shows them. The address of a picture is good until the page goes. */
export const forList = (all) => all.map(({ picture, ...one }) => ({ ...one, name: one.name && one.name !== "Untitled" ? one.name : say("Untitled", "Tanpa judul"), src: addressOf(one, picture) }));

/** The same picture has the same address, so that a list that is the same stays as it is. */
const addresses = new Map();
function addressOf({ id }, picture) {
	const before = addresses.get(id);
	if (before && before.name === picture?.name) return before.address;
	if (before) URL.revokeObjectURL(before.address);
	addresses.delete(id);
	if (!picture) return undefined;
	const address = URL.createObjectURL(picture);
	addresses.set(id, { name: picture.name, address });
	return address;
}

/** Why something can't be kept, by the `kind` of the error. */
export const whyNot = ({ kind, message }) =>
	({
		full: say("This browser has no room left.", "Tempat di browser ini sudah penuh."),
		refused: say("This browser keeps nothing here, as in a private window.", "Browser ini tidak menyimpan apa pun di sini, seperti di jendela privat."),
		elsewhere: say("This project is open in another tab.", "Proyek ini terbuka di tab lain."),
	})[kind] ?? say(`This browser could not save it: ${message}.`, `Browser ini gagal menyimpannya: ${message}.`);

/** Why a project file can't be opened, by what `unpack` says. */
export const whyNoProject = ({ kind, message }) =>
	message === "cut"
		? say("it ends too early, so it was not copied or downloaded whole", "file-nya terpotong, jadi belum tersalin atau terunduh utuh")
		: ({
				damage: say("it is no project file, or it is damaged", "ini bukan file proyek, atau file-nya rusak"),
				before: say("an older version made it. Open it in the installed version", "ini dari versi lama. Buka di versi yang dipasang"),
				newer: say("a newer version made it", "ini dari versi yang lebih baru"),
			}[kind] ?? message);
