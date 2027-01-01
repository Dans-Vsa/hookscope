import { createServer } from 'node:http';
import { HttpError, encodeBody, headerPairs, readBody, sendJson } from './http.js';

const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
const MAX_NAME = 80;
const MAX_API_BODY = 10_000;

/** Builds the HTTP server; the caller decides where it listens. */
export function createApp(store, { maxBody = 1_000_000 } = {}) {
  function inboxOr404(id) {
    const inbox = store.getInbox(id);
    if (!inbox) throw new HttpError(404, 'Inbox not found');
    return inbox;
  }

  function requestOr404(id) {
    const request = store.getRequest(Number(id));
    if (!request) throw new HttpError(404, 'Request not found');
    return request;
  }

  const capture = async ({ req, res, query, params: [inboxId, path] }) => {
    inboxOr404(inboxId);
    const body = await readBody(req, maxBody);
    // Checked again: the inbox may have been deleted while the body was arriving.
    inboxOr404(inboxId);
    const id = store.addRequest(inboxId, {
      method: req.method, path: path || '/', query, headers: headerPairs(req.rawHeaders), body,
    });
    sendJson(res, 200, { ok: true, id });
  };

  const api = [
    ['GET', /^\/api\/inboxes$/, ({ res }) => sendJson(res, 200, store.listInboxes())],
    ['POST', /^\/api\/inboxes$/, async ({ req, res }) => {
      const name = parseName(await readBody(req, MAX_API_BODY));
      sendJson(res, 201, store.createInbox(name));
    }],
    ['DELETE', /^\/api\/inboxes\/(\w+)$/, ({ res, params: [id] }) => {
      inboxOr404(id);
      store.deleteInbox(id);
      res.writeHead(204).end();
    }],
    ['GET', /^\/api\/inboxes\/(\w+)\/requests$/, ({ res, query, params: [id] }) => {
      inboxOr404(id);
      const search = new URLSearchParams(query);
      const limit = positiveInt(search, 'limit', 50, 200);
      const before = positiveInt(search, 'before', Number.MAX_SAFE_INTEGER);
      sendJson(res, 200, store.listRequests(id, { limit, before }));
    }],
    ['DELETE', /^\/api\/inboxes\/(\w+)\/requests$/, ({ res, params: [id] }) => {
      inboxOr404(id);
      sendJson(res, 200, { deleted: store.clearRequests(id) });
    }],
    ['GET', /^\/api\/requests\/(\d{1,15})$/, ({ res, params: [id] }) => {
      const request = requestOr404(id);
      sendJson(res, 200, { ...request, ...encodeBody(request.body) });
    }],
    ['GET', /^\/api\/requests\/(\d{1,15})\/body$/, ({ res, params: [id] }) => {
      const { body } = requestOr404(id);
      // Always a download: a captured HTML body must never run as a page of this site.
      res.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-disposition': `attachment; filename="request-${id}.bin"`,
        'x-content-type-options': 'nosniff',
      });
      res.end(body);
    }],
  ];

  async function handle(req, res) {
    const [path, ...rest] = req.url.split('?');
    const query = rest.join('?');

    const hook = path.match(/^\/in\/(\w+)(\/.*)?$/);
    if (hook) return capture({ req, res, query, params: hook.slice(1) });

    // Blocks DNS rebinding, and keeps the API private when a tunnel exposes the capture URLs.
    if (!LOCAL_HOST.test(req.headers.host ?? '')) {
      throw new HttpError(403, 'The API only answers on localhost');
    }

    const matches = api.filter(([, pattern]) => pattern.test(path));
    if (!matches.length) throw new HttpError(404, 'Not found');
    const route = matches.find(([method]) => method === req.method);
    if (!route) {
      res.setHeader('allow', matches.map(([method]) => method).join(', '));
      throw new HttpError(405, 'Method not allowed');
    }
    return route[2]({ req, res, query, params: path.match(route[1]).slice(1) });
  }

  return createServer(async (req, res) => {
    try {
      await handle(req, res);
    } catch (error) {
      if (req.destroyed && !req.complete) return; // the client hung up mid-request
      if (!(error instanceof HttpError)) console.error(error);
      if (res.headersSent) return res.destroy();
      if (error.status === 413) res.setHeader('connection', 'close');
      sendJson(res, error.status ?? 500, { error: error.status ? error.message : 'Internal error' });
    }
  });
}

function parseName(body) {
  let data;
  try {
    data = JSON.parse(body.toString() || '{}');
  } catch {
    throw new HttpError(400, 'Body is not valid JSON');
  }
  const name = data?.name ?? 'Untitled';
  if (typeof name !== 'string' || !name.trim() || name.trim().length > MAX_NAME) {
    throw new HttpError(400, `name must be 1 to ${MAX_NAME} characters`);
  }
  return name.trim();
}

function positiveInt(search, key, fallback, max = Number.MAX_SAFE_INTEGER) {
  const raw = search.get(key);
  if (raw === null) return fallback;
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || value < 1 || value > max) {
    throw new HttpError(400, `${key} must be a whole number from 1 to ${max}`);
  }
  return value;
}
