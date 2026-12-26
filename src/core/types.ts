// The contract between the editor and its tools. Each tool is one module in src/tools/,
// listed once in src/tools/index.ts, and never reaches into another tool or the shell.

/** A step's name, shown in the history and in Undo's hint: "Brightness +20", "Remove background". */
export type StepName = string;

/** How the picture area paints transparency behind the picture. */
export type Backdrop = { kind: 'checks' } | { kind: 'colour'; colour: string };

export interface Picture {
  bitmap: ImageBitmap;
  /** The opened file's name, kept for downloads ("beach.jpg" → "beach-no-background.png"). */
  name: string;
  /** The opened file itself, to open it again should the browser lose the picture. */
  file?: File;
}

export type EditorChange = 'open' | 'commit' | 'undo' | 'redo' | 'busy' | 'backdrop';

export interface Point {
  x: number;
  y: number;
}

export interface View {
  /** Maps a point in picture pixels to CSS pixels on the overlay. */
  pictureToScreen(point: Point): Point;
  /** Maps a point in CSS pixels on the overlay to picture pixels. */
  screenToPicture(point: Point): Point;
  /** Called whenever zoom, pan, the picture's visible part or the screen's density changes; returns a function that stops listening. */
  onViewChange(listener: () => void): () => void;
  /** This tool's own, kept over the picture's area on screen; empty and taking no pointer events until it's populated. */
  readonly overlay: HTMLElement;
}

export interface Editor {
  /** The current picture, or null before one is opened. The opened file itself is never changed. */
  picture(): Picture | null;
  /** Opens a new picture, which clears the history. Only src/open/ calls it: there the newest file wins over a slower one. */
  open(picture: Picture): void;
  /** Replaces the picture with a tool's result as one named step that undoes. */
  commit(step: StepName, bitmap: ImageBitmap): void;
  /** True while the picture on screen has changes that were neither downloaded nor copied: leaving would lose them. */
  isUnsaved(): boolean;
  /** Says that this state of the picture has been downloaded or copied. */
  markSaved(bitmap: ImageBitmap): void;
  undo(): void;
  redo(): void;
  /** The step Undo would take back, for its hint ("Undo Brightness +20"), or null. */
  undoName(): StepName | null;
  redoName(): StepName | null;
  /** Shows that work is running ("Downloading the model, 40 MB of 98 MB"); null clears it. */
  setBusy(message: string | null): void;
  busy(): string | null;
  /** View backdrop behind transparent pixels; opening a new picture resets it to checks. */
  backdrop(): Backdrop;
  setBackdrop(backdrop: Backdrop): void;
  /** Called after every change above; returns a function that stops listening. */
  onChange(listener: (change: EditorChange) => void): () => void;
}

/** What an open tool leaves with the shell: called, it takes the tool's settings off the panel. */
export interface CloseTool {
  (): void;
  /**
   * For a tool that shows a change before it is made: makes the one that waits, if there is one. False when that
   * failed; the tool's panel then says why. The shell calls it before a download or a copy, which it then leaves, and
   * before the tool closes or another picture opens, which go on.
   */
  finish?(): boolean;
}

export type ToolGroup = 'jobs' | 'adjust' | 'canvas';

export interface Tool {
  /** Also the job page's path for a job: 'remove-background' → /remove-background/. */
  id: string;
  /** Named by its result, never "AI": "Remove background". */
  name: string;
  /** A Lucide icon's name, such as 'eraser'. */
  icon: string;
  group: ToolGroup;
  /** Draws the tool's settings into its panel. */
  open(panel: HTMLElement, editor: Editor, view: View): CloseTool;
}
