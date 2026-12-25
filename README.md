# hubnx Photo

**A free photo editor that takes the background off a picture for you. It runs in your browser, and your pictures never leave your device.**

<a href="https://photo.hubnx.com/">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/pictures/cut-out-dark.webp">
    <img src="docs/pictures/cut-out-light.webp" alt="hubnx Photo with a dog cut out of its photo: checks stand where the background was, and the panel beside it offers colors to check the edges on." width="760">
  </picture>
</a>

Open [photo.hubnx.com](https://photo.hubnx.com/), drop a photo in, and pick the job you need. There's nothing to install and no account, watermark or daily limit.

[Open the editor](https://photo.hubnx.com/) · [Privacy](https://photo.hubnx.com/privacy/) · [Licenses](https://photo.hubnx.com/licenses/)

## What it does

- **Removes the background** from one photo, or from many at once. Check the edges on white, black or a color you pick.
- **Upscales** a small picture, from 128 pixels a side, to 2 or 4 times its size.
- **Resizes for every platform**: one photo in the size each social network asks for, all in one download, kept on its subject if you like.
- **Fixes the light, crops and resizes**: press Auto or use the sliders; crop freely or to a set ratio, straighten, turn and mirror; resize to exact pixels.
- **Saves** as PNG, JPG or PSD, and as WebP where the browser can write it (Safari can't), without the location or camera details the photo held.

After your first visit it opens and edits offline. The AI jobs need the internet once: the first time you use one, your browser downloads its model and keeps it, 98 MB to find the subject and 5 MB to upscale.

It isn't perfect yet: fine hair and glass are hard for the cut-out, and a PSD opens as one flat picture, without its layers.

## What's missing for you?

We want hubnx Photo to be the best free photo editor for a quick job, and we work on it every day. Which job do you still open another editor for? [Open an issue](https://github.com/hubnx/photo/issues) or write to [photo@hubnx.com](mailto:photo@hubnx.com).

## For developers

- **TypeScript and the browser's own parts, no framework.** Each tool is one folder in [src/tools/](src/tools/); the contract they share is [src/core/types.ts](src/core/types.ts).
- **The AI runs in the page**: BiRefNet lite finds the subject and Real-ESRGAN upscales, through ONNX Runtime Web in a worker. It uses the graphics card, checks what comes back, and goes on with the processor when that looks wrong. [packages/picture-models/](packages/picture-models/) is that part alone.
- **Nothing is uploaded.** The live site's content policy, which your browser shows among the page's response headers, lets the page connect only to its own server and to Hugging Face, where a model comes from. We count jobs, not people: [src/core/count.ts](src/core/count.ts) is all of it.

## Build it yourself

You need Node 24 and [pnpm](https://pnpm.io).

```sh
pnpm install
pnpm dev
```

Then open http://localhost:4180.

`pnpm compile`, `pnpm lint`, `pnpm test` and `pnpm build` are the checks. The upscaler's two model files aren't in this repository. To run that tool, put them where the site has them:

```sh
at=models/real-esrgan-general-x4v3-v0.67.0
curl -fL --fail-early --create-dirs -o public/$at/model.onnx https://photo.hubnx.com/$at/model.onnx -o public/$at/model.data https://photo.hubnx.com/$at/model.data
```

[CONTRIBUTING.md](CONTRIBUTING.md) says how the code is laid out.

## License

[AGPL-3.0](LICENSE). The AI models and libraries keep their own licenses, all listed at [photo.hubnx.com/licenses](https://photo.hubnx.com/licenses/).

Made by [Hub Nexus](https://hubnx.com).
