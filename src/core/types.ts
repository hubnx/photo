// The contract between the editor and its tools. Each tool is one module in src/tools/,
// listed once in src/tools/index.ts, and never reaches into another tool or the shell.

/** A step's name, shown in the history and in Undo's hint: "Brightness +20", "Remove background". */
export type StepName = string;

export interface Picture {
  bitmap: ImageBitmap;
  /** The opened file's name, kept for downloads ("beach.jpg" → "beach-no-background.png"). */
  name: string;
}

export interface Editor {
  /** The current picture, or null before one is opened. The opened file itself is never changed. */
  picture(): Picture | null;
  /** Opens a new picture, which clears the history. */
  open(picture: Picture): void;
  /** Replaces the picture with a tool's result as one named step that undoes. */
  commit(step: StepName, bitmap: ImageBitmap): void;
  undo(): void;
  redo(): void;
  /** The step Undo would take back, for its hint ("Undo Brightness +20"), or null. */
  undoName(): StepName | null;
  redoName(): StepName | null;
  /** Shows that work is running ("Downloading the model, 40 MB of 98 MB"); null clears it. */
  setBusy(message: string | null): void;
  busy(): string | null;
  /** Called after every change above; returns a function that stops listening. */
  onChange(listener: () => void): () => void;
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
  /** Draws the tool's settings into its panel; returns a function that removes them. */
  open(panel: HTMLElement, editor: Editor): () => void;
}
