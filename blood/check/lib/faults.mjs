/** What is wrong with the controls that are in view, as far as it can be counted. */
export const faultsOf = (page, tongue) =>
	page.evaluate((tongue) => {
		const out = [];
		const shown = [...document.querySelectorAll("button, input, select, textarea, .label, .name, .text, .side, h2, h3, p, a, li")].filter((one) => {
			if (one.closest("#access") || !one.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
			const { x, y, width, height } = one.getBoundingClientRect();
			if (!(width > 1 && height > 1)) return false;
			// Scrolled out of view: its middle is outside of what scrolls around it.
			// The body hides what stands beside the window too: that is a fault.
			for (let holder = one.parentElement; holder && holder !== document.body; holder = holder.parentElement) {
				if (!/auto|scroll|hidden|clip/.test(getComputedStyle(holder).overflow)) continue;
				const box = holder.getBoundingClientRect();
				if (box.width && box.height && (x + width / 2 < box.left || x + width / 2 > box.right || y + height / 2 < box.top || y + height / 2 > box.bottom)) return false;
			}
			return true;
		});
		const named = (one) => (one.ariaLabel || one.textContent || one.placeholder || one.localName).trim().replace(/\s+/g, " ").slice(0, 50);
		const inPanel = (one) => one.closest(".panel, .list, .lines, #tabs, #title, .inside, ul");
		for (const one of shown) {
			const box = one.getBoundingClientRect();
			const words = one.matches(".label, .name, .text, .side, h2, h3, p, a") && !one.children.length;
			if (words && one.scrollWidth > one.clientWidth + 1 && getComputedStyle(one).display !== "inline") out.push(`cut off: "${named(one)}"`);
			if (!inPanel(one) && (box.left < -1 || box.top < -1 || box.right > innerWidth + 1 || box.bottom > innerHeight + 1)) out.push(`outside the window: "${named(one)}"`);
		}
		// Two controls that lie on one place.
		const controls = shown.filter((one) => one.matches("button, input, select") && !one.closest("#menu, dialog, [popover]"));
		const topmost = document.querySelector("dialog[open], #menu:not([hidden]), #trimmer:not([hidden]), .aside:not([hidden])");
		if (!topmost)
			for (const one of controls) {
				const { x, y, width, height } = one.getBoundingClientRect();
				const holder = inPanel(one)?.getBoundingClientRect();
				const [px, py] = [x + width / 2, y + height / 2];
				if (holder && (py < holder.top || py > holder.bottom || px < holder.left || px > holder.right)) continue;
				const over = document.elementFromPoint(px, py);
				// What stays at the top of a list while it is scrolled lies over what goes by.
				let stays = over;
				while (stays && getComputedStyle(stays).position !== "sticky") stays = stays.parentElement;
				if (stays && !stays.contains(one)) continue;
				if (over && over !== one && !one.contains(over) && !over.contains(one) && !(over.closest("label") && over.closest("label").contains(one))) out.push(`covered: "${named(one)}" by ${over.id || over.className || over.localName} "${named(over)}"`);
			}
		if (tongue === "id") {
			// Words that are English beyond doubt.
			const english = /\b(the|and|with|your|this|that|from|here|file|files|add|open|close|delete|sound|sounds|speed|text|keep|show|more|settings|none|size|name|search|voice|not|quality|animation|position|nothing)\b/i;
			const same = /^(file|speed|text|Text styles|Drop shadow|Position|Sound effects?)$/i;
			// Files and what is in the film have their own names.
			const own = /\.(mp4|mp3|jpg|gif)\b|MY FIRST SHORT/;
			for (const one of shown) {
				if (one.children.length || one.closest(".tile, #stage, #projects li, #settings #details")) continue;
				const words = named(one);
				if (english.test(words) && !same.test(words) && !own.test(words) && !/[a-z]\.(mp4|mp3)/.test(words)) out.push(`English: "${words}"`);
			}
		}
		return [...new Set(out)];
	}, tongue);
