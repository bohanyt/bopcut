import { expect, test } from "bun:test";
import { joinNegativeValues } from "./cli-args";

test("a negative number after an option becomes its value; anything else stays as given", () => {
	expect(joinNegativeValues(["--loudness", "-14", "--gap", "-.5", "--size", "1080"])).toEqual(["--loudness=-14", "--gap=-.5", "--size", "1080"]);
	expect(joinNegativeValues(["--loudness=-14", "--json", "--times", "1,-1", "-h", "--name", "-intro"])).toEqual(["--loudness=-14", "--json", "--times", "1,-1", "-h", "--name", "-intro"]);
	expect(joinNegativeValues(["--loudness"])).toEqual(["--loudness"]);
	// A list of numbers that starts with a negative one is a value too.
	expect(joinNegativeValues(["--area", "-4,10, 30,-2", "--name", "-4,intro"])).toEqual(["--area=-4,10, 30,-2", "--name", "-4,intro"]);
});
