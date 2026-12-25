# Contributing to hubnx Photo

Thanks for helping. hubnx Photo is a free, open-source photo editor in the browser (AGPL-3.0).

## Before your pull request is merged

Before your first pull request is merged, sign the CLA by commenting on it. Signing for a company? Write to photo@hubnx.com for the Corporate CLA.

For anything larger than a fix, open an issue first, so you don't build what we can't take.

## Where things are

| Folder | What is in it |
|---|---|
| `src/tools/<tool>/` | One folder a tool: its panel, its styles, its work and its tests |
| `src/core/` | The open picture and its history, and the contract a tool is written to (`types.ts`) |
| `src/shell/` | The window: top bar, tools, panel, zoom, menus, keys |
| `src/open/`, `src/export/` | Opening a picture, saving one |
| `packages/picture-models/` | The AI models: which files, how they are fetched, kept and run |
| `phone/`, `phone.config.ts`, `phone.check.js` | The same editor as an app for phones and tablets: its icon, its settings, its check |
| `docs/` | How it is built (`building.md`), how it looks (`ui.md`), how the models are used (`picture-models.md`) |

## Run and check

With Node 24 and [pnpm](https://pnpm.io):

| What | Command |
|---|---|
| Install | `pnpm install` |
| Run it | `pnpm dev` |
| Check it | `pnpm compile`, `pnpm lint`, `pnpm test`, `pnpm build` |

A few rules the checks hold you to: colors and sizes come from `src/styles/tokens.css`, every control works from the keyboard and has a name a screen reader reads, and no picture leaves the browser. What we count is a name from the code, such as a finished job's, and never anything about the person ([src/core/count.ts](src/core/count.ts)).
