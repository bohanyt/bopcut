// The passes by name. `shaders.js` fills these in from the shader text; whoever draws reads `E.blur` and so on.

/** Every pass: the name of its fragment function, and of the vertex function it goes with. */
export const ENTRIES = [];
/** The number of each pass by its name. */
export const E = {};

/** The formats a pass draws into: colours of 8 bits a part, or numbers of 16. */
export const COLOR = 0;
export const FLOAT = 1;

/** What a pass does with what is there: write over it, lay its picture on it, or add to it. */
export const PLAIN = 0;
export const OVER = 1;
export const ADD = 2;
