import {
  Check, ChevronDown, CircleAlert, Crop, Download, Eraser, Eye, FlipHorizontal2, FlipVertical2, FolderOpen, Image, ImageUpscale, Plus,
  Redo2, RotateCcw, RotateCw, Scaling, Settings, Square, Sun, Undo2, X, createElement, type IconNode,
} from 'lucide';

export const icons = {
  Check, ChevronDown, CircleAlert, Crop, Download, Eraser, Eye, FlipHorizontal2, FlipVertical2, FolderOpen, Image, ImageUpscale, Plus,
  Redo2, RotateCcw, RotateCw, Scaling, Settings, Square, Sun, Undo2, X,
};

/** Converts a Lucide icon name (kebab-case like 'undo-2' or PascalCase like 'Undo2') to its icons key. */
export function toLucideIconKey(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return '';
  if (!/[-_\s]/.test(trimmed) && /^[A-Z]/.test(trimmed)) return trimmed;
  return trimmed
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
}

/** Resolves a Lucide icon node by kebab-case or PascalCase name, or null if not found. */
export function resolveIconNode(name: string): IconNode | null {
  const key = toLucideIconKey(name);
  return icons[key as keyof typeof icons] ?? null;
}

export interface IconOptions {
  size?: number;
  className?: string;
}

/** Creates a decorative Lucide SVG element. Falls back to a plain square and warns if unknown. */
export function createIcon(name: string, options: IconOptions = {}): SVGElement {
  const size = options.size ?? 20;
  let node = resolveIconNode(name);
  if (!node) {
    console.warn('shell.icon_missing', { name });
    node = icons.Square;
  }
  const attrs: Record<string, string | number> = {
    width: size,
    height: size,
    'stroke-width': 2,
    'aria-hidden': 'true',
    focusable: 'false',
  };
  if (options.className) {
    attrs.class = options.className;
  }
  return createElement(node, attrs);
}
