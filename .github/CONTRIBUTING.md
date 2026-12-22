# Contributing

bopcut is a personal project developed in stages according to [GOAL.md](../GOAL.md).

**Found a bug or have an idea? [Open an issue](https://github.com/bohanyt/bopcut/issues/new/choose), and we take it from there.** Pull requests are only for the owner of this repository, so please do not write code for one. The license is MIT: you are free to fork bopcut and change your own copy.

**Nemu bug atau punya ide? [Buka issue](https://github.com/bohanyt/bopcut/issues/new/choose), nanti kami yang kerjain.** PR cuma buat pemilik repo, jadi nggak usah nulis kode buat PR. Lisensinya MIT: kamu bebas fork bopcut dan ngubah salinanmu sendiri.

Rules for the owner's changes:
- One stage or fix = one branch + one PR to `main`.
- CI must pass: `bun run build`, `bunx tsc --noEmit -p .`, and `bun test` in `apps/web`.
- The PR description includes the change, the "Done when" criteria from GOAL.md, and test evidence.
- Rules for agents changing code are in [AGENTS.md](../AGENTS.md).
