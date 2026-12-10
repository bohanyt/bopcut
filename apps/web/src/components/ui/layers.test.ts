import { expect, test } from "bun:test";

const read = (file: string) => Bun.file(new URL(file, import.meta.url)).text();
const layers = async (file: string) => [...(await read(file)).matchAll(/(?<![\w-])z-(\d+)(?!\w)/g)].map((match) => Number(match[1]));

test("menus, pickers and tooltips open above a sheet or dialog, so the ones inside them can be seen and tapped", async () => {
	// On a phone, the Properties and Assets panels sit in a sheet; a menu under its overlay cannot be reached.
	const modal = Math.max(...await layers("./sheet.tsx"), ...await layers("./dialog.tsx"));
	const below: string[] = [];
	for (const file of ["./dropdown-menu.tsx", "./context-menu.tsx", "./popover.tsx", "./select.tsx", "./tooltip.tsx"]) {
		const found = await layers(file);
		if (found.length === 0) below.push(`${file}: no layer`);
		for (const layer of found) if (layer <= modal) below.push(`${file}: z-${layer}`);
	}
	expect(below).toEqual([]);
});
