import type { Tool } from '../core/types';
import { cropTool } from './crop';
import { lightTool } from './light';
import { removeBackgroundTool } from './remove-background';
import { upscaleTool } from './upscale';
import { resizeForSocial } from './resize-for-social';
import { resizeTool } from './resize';

// Every tool, in the rail's order. A new tool adds one import and its name here.
export const tools: Tool[] = [removeBackgroundTool, upscaleTool, resizeForSocial, lightTool, cropTool, resizeTool];
