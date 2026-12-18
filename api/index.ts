import type { IncomingMessage, ServerResponse } from 'http';
import { createServerApp } from '../server.ts';

let cachedHandler: Promise<(req: IncomingMessage, res: ServerResponse) => unknown> | null = null;

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  if (!cachedHandler) {
    cachedHandler = createServerApp({ serverless: true }).then(
      ({ app }) => app as unknown as (req: IncomingMessage, res: ServerResponse) => unknown
    );
  }
  const app = await cachedHandler;
  return app(req, res);
}
