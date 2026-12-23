import type { Tool } from '../core/types';
import { cropTool } from './crop';
import { lightTool } from './light';
import { removeBackgroundTool } from './remove-background';
import { upscaleTool } from './upscale';
import { resizeForSocial } from './resize-for-social';
import { resizeTool } from './resize';

// Every tool, in the rail's order. A part adds its tool with one import and one line here.
export const tools: Tool[] = [removeBackgroundTool, upscaleTool, resizeForSocial, lightTool, cropTool, resizeTool];
