import type { StepName, Tool, ToolGroup } from '../core/types';

/** Rail order: jobs first, then adjustments, then canvas tools. */
export const TOOL_GROUP_ORDER: readonly ToolGroup[] = ['jobs', 'adjust', 'canvas'];

export const TOOL_GROUP_LABELS: Record<ToolGroup, string> = {
  jobs: 'Jobs',
  adjust: 'Adjust',
  canvas: 'Canvas',
};

/** Accessible name and tooltip text for the Undo button. */
export function undoHint(step: StepName | null): string {
  return step ? `Undo ${step}` : 'Undo';
}

/** Accessible name and tooltip text for the Redo button. */
export function redoHint(step: StepName | null): string {
  return step ? `Redo ${step}` : 'Redo';
}

export interface OrderedToolGroup {
  group: ToolGroup;
  label: string;
  tools: Tool[];
}

/** Groups tools in rail order (jobs, adjust, canvas), omitting empty groups. */
export function groupTools(tools: readonly Tool[]): OrderedToolGroup[] {
  const buckets = new Map<ToolGroup, Tool[]>(TOOL_GROUP_ORDER.map((group) => [group, []]));
  for (const tool of tools) {
    buckets.get(tool.group)?.push(tool);
  }
  const ordered: OrderedToolGroup[] = [];
  for (const group of TOOL_GROUP_ORDER) {
    const items = buckets.get(group);
    if (items && items.length > 0) {
      ordered.push({ group, label: TOOL_GROUP_LABELS[group], tools: items });
    }
  }
  return ordered;
}
