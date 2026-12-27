/** Whether an error's words say that the disk of the projects folder is full (the storage route, or the system's own code). */
export const saysDiskFull = (words: string): boolean => /\b(?:ENOSPC|EDQUOT)\b|\bThe disk with the projects folder is full\b/.test(words);
