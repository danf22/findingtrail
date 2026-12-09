import type { Writable } from 'node:stream';
/** Globals that the Lambda Node.js runtime provides for response streaming. */
declare global {
  // eslint-disable-next-line no-var
  var awslambda:
    | {
        streamifyResponse<E, C>(fn: (event: E, stream: Writable, context: C) => Promise<void>): (event: E, stream: Writable, context: C) => Promise<void>;
        HttpResponseStream: { from(stream: Writable, meta: { statusCode: number; headers?: Record<string, string> }): Writable };
      }
    | undefined;
}
export {};
