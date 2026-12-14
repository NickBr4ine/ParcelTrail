import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { Ledger, RequestError, statuses } from './ledger';

function slug(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.length > 64 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)) {
    throw new RequestError(400, `${field} must be a lowercase slug, up to 64 characters`);
  }
  return value;
}

async function body(req: IncomingMessage, keys: string[]): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 8192) throw new RequestError(413, 'Body exceeds 8 KiB');
    chunks.push(chunk);
  }

  let data: unknown;
  try {
    data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new RequestError(400, 'Expected valid JSON');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
      Object.keys(data).length !== keys.length || !keys.every(key => Object.hasOwn(data, key))) {
    throw new RequestError(400, `Expected exactly these fields: ${keys.join(', ')}`);
  }
  return data as Record<string, unknown>;
}

function send(res: ServerResponse, code: number, payload: unknown) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

export function parcelServer(path: string) {
  const ledger = new Ledger(path);
  const server = createServer(async (req, res) => {
    try {
      const route = req.url?.split('?')[0] ?? '';
      if (req.method === 'POST' && route === '/parcels') {
        const input = await body(req, ['id']);
        return send(res, 201, ledger.create(slug(input.id, 'id')));
      }

      const match = /^\/parcels\/([^/]+)(\/events)?$/.exec(route);
      if (match) {
        const id = slug(match[1], 'id');
        if (req.method === 'GET' && !match[2]) {
          return send(res, 200, ledger.read(id));
        }
        if (req.method === 'POST' && match[2]) {
          const input = await body(req, ['eventId', 'status']);
          const status = statuses.find(value => value === input.status);
          if (!status) throw new RequestError(400, 'Unknown status');
          const result = ledger.advance(id, slug(input.eventId, 'eventId'), status);
          return send(res, result.duplicate ? 200 : 201, result);
        }
      }
      send(res, 404, { error: 'Route not found' });
    } catch (error) {
      if (error instanceof RequestError) return send(res, error.code, { error: error.message });
      console.error(error);
      send(res, 500, { error: 'Internal error' });
    }
  });
  server.once('close', () => ledger.close());
  return server;
}
