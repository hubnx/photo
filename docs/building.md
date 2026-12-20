# How to build a part of hubnx Photo (read first)

hubnx Photo is a free photo editor in the browser. Each common job takes one step (remove the background, remove an object, select, upscale, resize for every platform), on models that run on the person's own computer, with no account and nothing uploaded. Release 1 is the jobs; release 2 adds the editor behind them (layers, masks, adjustments).

- **Read first**: your part's row in `docs/release-1.md`; `docs/ui.md` §1, §2 and the sections your row names; `docs/picture-models.md` if your part runs a model; `docs/gate0.md` for the measured numbers. Read only the sections you need (`grep -n '^#' docs/*.md`).
- **The contract** is `src/core/types.ts`: a tool gets its settings panel and the `Editor`, reads `editor.picture()`, and puts its result back with `editor.commit('<step name>', bitmap)`, which undoes. A step's name carries its value ("Brightness +20", "Rotate right").
- **Where code goes.** A tool is one folder, `src/tools/<tool-id>/`, with an `index.ts` exporting a `Tool`; add it to `src/tools/index.ts` with one import and one line. Never edit another part's folder. The shell (`src/shell/`) is part p03's; opening is `src/open/`, downloads `src/export/`, the models `packages/picture-models/`.
- **Look**: only the variables in `src/styles/tokens.css`; no new colours, no hard-coded pixel sizes (use `rem` or the tokens). Icons from the `lucide` package. Each job is named by its result ("Remove background"), never "AI", no sparkle icon. US English. Every control has a name a screen reader reads, and works from the keyboard.
- **Never name the models package's temporary `not-built` error code**: it goes when the package is built (p06), and code naming it then stops compiling. Handle the codes `docs/picture-models.md` lists and any other error with one general message.
- **Nothing leaves the computer**: no analytics, no tracking, no network call except a model's download inside `packages/picture-models/`. The opened file is never changed.
- **Dependencies** from npm's registry only (the build machine reaches nothing else), each named with its reason in your last message. Licences MIT, BSD, ISC, Apache-2.0 or MPL-2.0. Never: IMG.LY's background removal, BRIA's RMBG models, FLUX dev or klein 9B, GIMP or Krita code, `psd.js` (unlicensed). PSD uses `ag-psd` (MIT).
- **Tests**: a unit test (`*.test.ts` beside the module) wherever a bug would be silent: sizes, names, maths, history steps. Code that needs a real canvas or GPU keeps its logic in plain functions that a test can reach.
- **`vite.config.ts`'s `test.setupFiles` keeps `tests/helpers/orphan-watchdog.ts` first**: a test worker whose vitest died ends itself instead of holding the computer at full load.
- **Run before you commit**: `pnpm compile`, `pnpm lint`, `pnpm test`. All must pass. Never weaken or delete a test to pass.
- **Commit once** (a fix round: one more commit), the first line starting with your part's id (`p03-shell: …`), the message saying what changed and why.
- **Out of scope unless your row says so**: hosting, keys, sign-in, money, the daily counts, the feedback form, anything another part's row names.
- **Your last message** says what you built, what you could not, any choice the reviewer should check, and what the docs should gain (the reviewer edits `docs/`).
