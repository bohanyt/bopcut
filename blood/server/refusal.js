/** A failure with a reason for a person, and a `kind` as the module's answers have it. */
export class Refusal extends Error {
	constructor(kind, why, more) {
		super(why);
		this.name = "Refusal";
		this.kind = kind;
		Object.assign(this, more);
	}
}
