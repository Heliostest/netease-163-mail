import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { describeError } from '../errors.js';
import { errorResult, type ToolDeps } from './common.js';

export function guard<Args>(
  deps: ToolDeps,
  toolName: string,
  handler: (args: Args) => Promise<CallToolResult>,
): (args: Args) => Promise<CallToolResult> {
  return async (args: Args): Promise<CallToolResult> => {
    const started = Date.now();
    try {
      return await handler(args);
    } catch (error) {
      const message = describeError(error, deps.secrets());
      deps.log(`${toolName} failed after ${Date.now() - started} ms: ${message}`);
      return errorResult(message);
    }
  };
}
