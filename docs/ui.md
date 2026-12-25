# hubnx Photo's design system

Decided 2026-12-17, before the first screen. Built from seven rivals' interfaces and their users' words on them (about 12 quotes each; a quote below is named by rival and number), and from hubnx Music's system. Widths, wording and layouts here are decisions, not yet tested on a person. **Builders: read §1, §2 and the section for the part you build.**

**[any canvas]** marks a rule that fits every canvas editor; hubnx Design starts from those.

## 1. In one minute

- **The picture is the only colourful thing on screen.** Pure grey around it, one blue for the next step and for what's on.
- **Tools at the left, the tool's settings beside them, the picture in the middle, what it's made of (layers, history) at the right.** Release 1 has no right column; release 2 adds it and nothing else moves.
- **A control never moves once shipped.** It is the loudest complaint in the research: Photoshop 11, Pixlr 6 and 9, Lightroom 6, 9 and 10, Snapseed 1.
- **Each job is named by its result** ("Remove background"), with no sparkle and no "AI" label (Pixlr 1: "flooding everything with ai").
- **Every change shows at once, has a name in the history, and undoes.** The opened file is never changed.

## 2. Hub Nexus's shared set

Every Hub Nexus app uses the same greys, meanings, type, spacing and icons; each product has its own accent (§3). Copied here on 2026-12-20 so this repo stands on its own. If they ever differ, the shared set wins and this copy is fixed.

| Role | Light | Dark | Notes |
|---|---|---|---|
| Page | `#ffffff` | `#0a0a0a` | Pure greys, no tint: a tinted panel changes how the photo beside it looks |
| Surface: sidebar, card, panel | `#f5f5f5` | `#171717` | Also the ground around the picture being edited |
| Surface 2: a panel in a panel | `#eeeeee` | `#262626` | The darkest light ground on which muted text still passes |
| Text | `#0a0a0a` | `#fafafa` | 14.5:1 or more on every ground |
| Muted text | `#6c6c6c` | `#a1a1a1` | 4.5:1 or more on every ground |
| Line | `#e5e5e5` | white at 10% | Decoration only: never the one sign of where a field is |
| Edge of a field | `#808080` | `#737373` | 3:1 or more on every ground; only on a control known by its outline alone (§3) |
| Danger | `#b42318` | `#ff6467` | |
| Success | `#166534` | `#44c166` | |
| Warning | `#5a4300` on `#fff4d6` | `#f6e3a8` on `#3a3016` | |

- **Meaning is never colour alone**: danger, success and warning carry a word or an icon too.
- **Type:** the system's own font (`system-ui`), nothing downloaded. Sizes 12, 14, 16, 18, 20, 24, 36, 48, plus 13 for this dense tool. Weights 400, 500 and 600. Line height 1.5 for controls and lists, 1.25 for headings. Fields on a phone are 16 px or more, or an iPhone zooms the page. Numbers that change in place use tabular figures.
- **Spacing:** 4, 8, 12, 16, 24, 32, 48, 64.
- **Icons:** Lucide (ISC, part MIT: both on the licenses page). 16 px in buttons and rows, 20 px in toolbars, 24 px in a phone's bottom bar and empty screens; line weight 2; the text's own colour; filled only to show *on*.
- **Phone screens** (one layout across Hub Nexus): top right, search, then the bell if the app has notifications, then the person's picture; bottom right, a floating + for the one main way to make something, with its own word; a bottom bar only with three places or more, each icon with a word under it, 44 pt targets.

Where Photo uses each size:

| Size | Use |
|---|---|
| 12 | The word under a tool's icon, hints, a layer's second line, shortcuts in menus |
| 13 | Slider names, number boxes and layer names, at 1280 px and wider only; 14 below |
| 14 | Buttons, menus, fields, messages |
| 16 | A panel's title; every field on a phone |
| 20, 24 | A dialog's title; a job page's heading |

**Interface size** [any canvas]: Settings offers Standard, Large (115%) and Largest (130%). Sizes are set in `rem`, so the whole interface follows. Why: "tiny interface text" (Pixelmator 10), "significantly smaller" icons on a 4K screen (Photoshop 12), and Photopea answers "too small" with browser zoom.

## 3. Colour: Photo's own

| Role | Light | Dark | Contrast, computed |
|---|---|---|---|
| **Accent**: main button's fill, slider fill, switch on | `#0c6cb3` | `#0c6cb3` | white on it 5.51. The fill against dark Page 3.59, dark Surface 3.25; 2.75 on dark Surface 2, so it never sits there |
| Main button, pointer over | `#095a96` | `#0f78c6` | white on it 7.21 and 4.64 |
| **Accent as words, icons, focus ring** | `#0c6cb3` | `#7cc4ff` | light: 5.51 on Page, 5.05 on Surface, 4.75 on Surface 2. Dark: 10.56, 9.56, 8.07 |
| Selected: the active tool, the chosen layer or step | `#e6f1fb` | `#12304a` | text 17.29 and 13.0 · muted 4.59 and 5.25 · accent words 4.81 and 7.24 |
| Edge of a field | `#808080` | `#737373` | the shared set's (§2): 3.4:1 and 3.19:1 or more on all three grounds. **Only on a control known by its outline alone**: a text box, a checkbox, the number box beside a slider, a switch that is off. Never on buttons with words or an icon, cards, panels or dividers, which keep the shared *Line* or none |
| Ground around the picture | shared *Surface* | shared *Surface* | pure grey, so it doesn't change how the photo looks |

**Why this blue.** Compared by perceived distance (OKLab) with every app's accent, the app tiles, danger and success, the nearest is Typing's teal tile at 12.5 (higher is further apart). The other hues sit on top of something: orange `#b8460b` is 6.0 from danger, green `#4d7c0f` 3.2 from Agent, violet `#7c3aed` 7.5 from Music. The only further colours are near-black browns. In dark, its words colour `#7cc4ff` is nearest Globe's `#8fa3ff` (8.7) and Music's `#a5a1ff` (9.8), then Typing's `#5fc4a6` (13.6): close, but never side by side on one screen, so it stays (checked 12-18). Blue is also what Photoshop, Lightroom and Pixlr use for "active", so people read it already. Photo stays itself through its greys, type and layout, never Adobe's look. The app's tile takes the same blue (white on it 5.51); its glyph is drawn when the repo exists.

- **The accent means two things only**: the next step (one main button) and "this is on". Pixelmator's one coral does this, and its users credit a design that follows one system (Pixelmator 2). GIMP has no accent, and nothing there says what to do next.
- **One main button at a time** [any canvas]. While a tool waits for a press, its button is the main one ("Remove object"). Otherwise it is **Download**, top right. The other turns secondary in its place; neither moves.
- **No special colour for AI.** Release 3's paid steps show their price in the button instead ("Generate, about $0.04").
- **Marks over the picture** [any canvas]: white 1 px with a near-black 1 px outside it, so a crop frame, a selection or a handle shows on any photo. A mask shows as red at 50%; release 2 lets the person choose green, for a red subject.
- **Transparency**: 8 px checks, `#ffffff` and `#e5e5e5`, in both themes; a button switches to a black, white or chosen colour, since a white cut-out vanishes on white.
- **Light and dark follow the computer**, with a switch in Settings. A high-contrast set sits on top, as on hubnx.com.

## 4. Corners, heights, widths

Music's values, so the two read as one family.

| Part | Value |
|---|---|
| Corners | 6 controls · 10 panels that float, cards, dialogs · pill for chips and switches |
| Heights | 32 number boxes, chips, panel icons · 40 buttons and fields · 48 the main button at a panel's foot · 44 at least for anything a finger presses |
| Tool rail | 80 wide: room for "background" at 12 px |
| Settings panel, right column | 280 each |
| Dialog | 560 at most |
| Top bar | 56 |

Panels are flat, opaque and split by the shared *Line*: no cards in cards, and never see-through. Pixelmator's glass panels need settings of their own to stay readable. Only a menu, a dialog or a folded panel opened over the picture has a shadow.

## 5. One look per kind of control

| Kind | Look and behaviour | Why |
|---|---|---|
| **Tool** [any canvas] | 20 px icon with its name under it. Active: *Selected* fill, accent icon and word. Hover or keyboard focus shows the name and shortcut. **No hidden groups**: in release 2 a rail entry is a job (Select, Paint, Retouch, Adjust) and its tools are a named list at the top of its panel | Photoshop's web *Select* panel. Against "Menus hidden behind menus" (Photoshop 3) and "Just finding the one you need takes forever" (Photopea 6) |
| **Settings panel** [any canvas] | Named after the tool. Top: title, then **Auto** where there is one, full width (under a picture, beside the title). Middle: the settings. Foot, always in view: the job's button, or **Reset**. Rare settings under *More* | Pixelmator's pane; Music's *Make song* at the foot; Music's rule of one step with the depth under *More* |
| **Slider** [any canvas] | Name at the left and number box at the right on one line, track under them. Fill runs from zero, which is the middle when a value goes both ways. Type a number, use arrow keys (Shift for 10), double-click to reset. The focus ring goes round the thumb. A coloured track only where it explains the value (hue, temperature). The number box stays on a phone | "the sliders to adjust amounts by number is an absolutely atrocious design decision" (Photoshop 1); "I can't see the # scale" (Pixlr 6) |
| **Buttons** | Music's four: **main** (accent fill), **secondary** (Surface 2 fill, no border), **quiet** (words, fill on hover), **icon** (square, quiet, always with a spoken name and a hint). Destructive: danger-coloured words, never filled | One family; GIMP's dialogs end in equal grey buttons |
| **Choice of 2 to 4** | Segmented, all visible (2× · 4×) | One press, not two |
| **Field, select** | Field: 40 high, *Edge of a field*, unit inside ("1080 px"). Select: a secondary button with its value and a chevron, so no edge (the shared scope) | Clarity check: numbers carry their meaning |
| **Switch, checkbox** | Accent when on, plus its position or tick. Off: *Edge of a field* round the box or track | State never by colour alone |
| **Menu** [any canvas] | 32 px rows: words, then the shortcut in muted. A right-click menu holds 8 rows at most, for the thing clicked | "the time it takes to find the line you want out of 30 plus" (Photoshop 4) |
| **Command search** [any canvas], release 2 | "/" or Ctrl/⌘ K. Each result shows where the command lives | GIMP's "/"; "an option to search for a tool?" (Snapseed 11) |
| **Dialog** | Title and close on top, actions at the foot with the main one at the right. Only for a question or a form: never for a tool, so the picture stays visible. `shared/web-parts`' `popup` draws it | Music's |
| **Next-steps bar**, release 2 | Only beside a live selection, three actions at most, with an off switch | Loved ("just what you need right next to where you need it", Photoshop 5) and switched off by others |

`shared/web-parts` gives the pop-up, the feedback form, the licenses page, *More from Hub Nexus*, the email chooser and the platform sizes. Its styles read these names, so Photo's tokens use them too: `--accent`, `--ink`, `--muted`, `--line`, `--surface`, `--surface-2`, `--wrong`, `--radius`, `--shadow`. Controls for editing (tool, slider, panel, layer row) don't exist there. Photo writes them, and they move to `shared/` when another app needs the first one. **The layer row is built so each app fills the first icon, the second line and the right-hand controls** (asked by hubnx Music, 12-17), so Music uses it for tracks instead of writing its own.

## 6. Layout by screen [any canvas]

| Screen | Arrangement |
|---|---|
| **1280 and wider** | Top bar · rail 80 · settings 280 · picture · right column 280 (release 2: **Layers**, with **History** as the tab beside it). On very wide screens the picture takes the extra room; panels don't stretch |
| **900 to 1279** (laptop, sideways tablet) | The same, with the right column folded to two buttons, Layers and History, that open it over the picture's edge |
| **Under 900** (phone, upright tablet) | Top bar, picture, then the open tool's settings **under** the picture, then the tools as one row at the bottom, icon and word, sliding sideways in editing order and fading at the edge while there is more. Layers opens from a button in the top bar |
| **Sideways phone** (under 500 high) | The tools row and the settings move beside the picture. A tool's title scrolls with its settings; its foot stays in view |

- **Top bar**: hubnx Photo and the file's name at the left, then a folder that opens another picture, while one is open; undo, redo and zoom in the middle; **Download** at the right. On a phone, zoom is a pinch and the bar keeps undo, redo and Download, with the folder in the name's place while a picture is open. At 100% each picture pixel takes one pixel of the screen, so on a sharp (Retina) screen the picture is as sharp as it can be, and smaller than on an older one.
- **Each side folds with one press** and stays folded next time. Photopea's columns do; a box that "can't be removed" is the complaint (Photopea 10).
- **Nothing covers the picture on a phone.** Snapseed 2: "your finger is in the way of the tool interface"; 3, 5 and 6 say its controls are too big. The settings take a third of the height, or what three sliders need, never more than half, and scroll inside; Resize's numbers matter more than the picture and may take three fifths. A question (§8) takes their place, and that of the start card's words and button, until it is answered or put away.
- **A phone's start screen** follows the shared phone layout (§2): the floating + reads *Open a picture*, and the card says *Edit a picture*, since a phone has nothing to drop. The bar leaves out Undo and Redo until a picture is open, so the name fits. Photo has no account, bell or search in release 1, so those places stay empty.
- **Not the desktop shrunk**, as Photopea's phone picture shows: the same words and controls, rearranged.
- **Gestures** [any canvas]: pinch to zoom, two fingers to move, hold the picture to see the original, two-finger tap to undo. Each also has a button.
- **Before and after**: press and hold in release 1; a divider to drag joins in release 2 (Lightroom).
- **Without a mouse** [any canvas]: every tool by keyboard. A crop or selection can be typed as position and size and moved with arrow keys, as Music's can be typed as two times.

## 7. Layers and history: the family with Music and Video

| Part | Photo | Music and Video |
|---|---|---|
| **The opened file** [any canvas] | Never changed: edits are a list over it, and each effect shows before it's kept | The same: decided in Music (`features/editor.md`, 3) and in Video (a tool shows its proposal, which undoes) |
| **History** [any canvas] | Every change is a named step with its value ("Brightness +20"). Press a step to go back; later steps turn muted and stay until the next change. Release 1 has undo and redo, whose hint names the step ("Undo Brightness +20"); the list comes in release 2, and going back brings back that step's selection (both from Music, 12-17) | **Music: the same** (12-17). Undo and Redo name the step in its release 1, the list comes in its release 2. Its steps also say where ("Gain +3 dB · 1:12 to 1:40"), and going back brings back that step's selection. **Video** (12-17): if it builds a named history, a tab at the right like ours; its tool list is ranked 12-21 |
| **Saving** | Release 2: after every change, about a second later | Music after every change; Video about a second after each |
| **A layer's row** [any canvas] | 48 high: eye, thumbnail, name with a muted second line (its kind or size), mask, lock. Chosen: *Selected* fill. Top of the list is the front. Blend and opacity sit above the list | A track's row is the same thing: on/off, name, kind, lock, level. Video takes these parts and words (12-17); its rows may be lower than 48 so more tracks fit, set from 12-22. **Music takes** the name, muted second line, *Selected* fill, the lock that's always shown and unlocks with a press, and 48 high when folded. **Its differences, since sound isn't a picture**: a speaker (Mute) in the eye's place, Solo beside it, the level on the row, no thumbnail or mask, taller when open for its waveform, and called Tracks, not Layers |
| **A locked layer** | Its lock is always shown, and pressing it unlocks | "Layers randomly lock without a coherent way to UNLOCK it" (Photopea 7) |
| **An adjustment** | A layer like any other. One card open at a time in the settings panel | Pixelmator stacks every card: "so feature packed that it can get confusing" (Pixelmator 11) |
| **Settings panel's side** | Left, beside the tools | **Video: right, a chosen difference** (12-17). Its left holds what goes into the video (clips, transcript, titles), and CapCut and DaVinci Resolve put the selected clip's settings at the right |
| **Words** | Undo, Redo, History, Reset, Layers, Auto | The same words wherever the same thing exists |

One word differs on purpose: Photo says **Download**, since a browser puts the file in Downloads. The desktop apps save or export to a place the person picks.

## 8. Empty, loading and error states

| State | What shows | Why |
|---|---|---|
| **No picture** | One card on the ground: "Drop a picture here", the main button **Open a picture**, "or paste one". Under it three sample pictures to try, then the jobs by name. One line: "Your picture stays on this computer." A job's page has the same card under that job's heading | Photoshop's and Pixlr's drop cards. None of the seven documents a sample picture, so a person without a file at hand can't try theirs |
| **Nothing in a panel** | One line and one next step: "No layers yet. Add text or a picture." | Pixlr's hints name the fix |
| **Opening** | The picture first, the tools ready; a job's model loads only when that job opens | Photoshop on the web has "a noticeable delay when opening a file" (a search summary) |
| **Changes not downloaded** | Closing or reloading the tab brings the browser's own question. Another picture opened, dropped or pasted over them is asked about first, in the banner: "Your changes to this picture aren't downloaded yet. Opening another one loses them." with **Open anyway** on a line of its own. A question stands in ink, not in the red of an error. Nothing is asked about a picture as it was opened, or as it was downloaded or copied | The app keeps no copy, so what isn't downloaded is gone. Safari on iPhone and iPad never asks on leaving |
| **First use of a job with a model** | Before it starts: "Downloads once (98.5 MB), then works offline." Then a bar with real megabytes, and Cancel | Music's rule: the size is shown first |
| **Working** | Under 0.3 s nothing. Then the job's button becomes its progress with **Cancel** beside it, and the picture stays in view | Only Lightroom documents one, a progress bar for its cloud jobs |
| **Done** | The result in place, a step in the history, Download as the main button | The next step is visible |
| **Error** | In the panel where it happened, in words: the cause, then the fix, with a button when there is one. The picture and earlier edits stay | Pixlr: "This tool only works with image layers" |

Words to start from: "Photo can't open this kind of file. Try PNG, JPG, WebP, AVIF, GIF, BMP or PSD." · "Removing a background needs one download first (98.5 MB). Connect to the internet and try again." · "This picture is too large for this browser's memory. Make it smaller, then try again." with **Resize** · where the model itself finds no room, so that no smaller picture helps: "This browser has too little memory left to remove the background. Close other tabs and try again, or use a device with more memory." · at the start of a page whose tab was stopped in the middle of a job, as phones do: "The editor was stopped while it worked, most likely because this browser's memory was full. Open your picture again. If that happens twice, try a smaller picture or a device with more memory." (`src/shell/stopped.ts`)

## 9. First use

- **No tour and no welcome pop-up.** The start card is the first screen. Photopea puts a Welcome Screen over its start screen that has to be closed.
- **Each settings panel opens with one sentence** on what to do ("Brush over what you want gone."), which goes after the first use.
- **Permissions are asked at the moment they're needed**, never at the start (Pixlr 8).
- **No account, ad or price in the way**: ads are the clutter in Photopea 9 and 10 and Pixlr 7.

## 10. Done when

- Every colour, size, corner, height and space in the styles is a token, and a test refuses anything else (Music's `style-tokens.test.ts` is the model).
- A new control takes a kind from section 5; a new kind gets a row here first.
- The clarity check passes at every size, light and dark, at all three interface sizes.
- Beside Photoshop on the web and Pixelmator Pro, screen for screen, it looks the same tier or better.
