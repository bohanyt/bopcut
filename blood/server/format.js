// The format of what a version of the editor writes into a project's folder, as one number. It goes up by one whenever
// a version before could not read what this one writes: when `VERSION` of project/project.blood, `STEP_FORMAT` of
// project/wire.blood, `HISTORY_FORMAT` of project/keep.blood or `LOG_FORMAT` of store.js does (format.test.mjs holds
// them together). Two versions with one number read each other's projects.
export const FORMAT = 1;
