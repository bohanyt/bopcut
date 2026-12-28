/** The words of what only the page does, in the person's language. The interface has its own (shell/words.blood). */
export const say = (english, indonesian) => (document.documentElement.lang === "id" ? indonesian : english);
