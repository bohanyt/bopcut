/** The editor's own server says in a header of its pages that it is there (app/pages.js). A website does not. */
export const hasServer = !!performance.getEntriesByType("navigation")[0]?.serverTiming?.some(({ name }) => name === "editor");
