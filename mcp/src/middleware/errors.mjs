// The last middleware of the app. Whatever fails before a route has answered (a body that is not
// JSON, a body over the limit, a bug in a handler), the client receives a small JSON-RPC error and
// nothing else: no stack trace, no file path, no library text. Details go to the log only.
//
// Why it exists: without an error handler, Express falls back to its own, which prints the full
// stack trace into the response whenever NODE_ENV is not "production". Safety must not depend on
// an environment variable being set.
//
// The HTTP status stays what it was (400, 413, ...), so only the body changes.
const BODY_ERRORS = {
  'entity.parse.failed': [400, -32700, 'Parse error: Invalid JSON'],
  'entity.too.large': [413, -32600, 'Request body too large'],
  'entity.verify.failed': [403, -32600, 'Request body rejected'],
  'request.aborted': [400, -32600, 'Request aborted'],
  'request.size.invalid': [400, -32600, 'Request body does not match its declared length'],
  'stream.encoding.set': [500, -32603, 'Internal error'],
  'stream.not.readable': [500, -32603, 'Internal error'],
  'parameters.too.many': [413, -32600, 'Too many parameters'],
  'charset.unsupported': [415, -32600, 'Unsupported charset'],
  'encoding.unsupported': [415, -32600, 'Unsupported content encoding'],
};

export function finalErrorHandler(err, req, res, next) {
  if (res.headersSent) return next(err); // too late to answer: let Express close the connection
  const known = BODY_ERRORS[err?.type];
  const claimed = Number(err?.status ?? err?.statusCode);
  const status = known?.[0] ?? (Number.isInteger(claimed) && claimed >= 400 && claimed <= 599 ? claimed : 500);
  const [code, message] = known ? known.slice(1) : status >= 500 ? [-32603, 'Internal error'] : [-32600, 'Invalid request'];
  // A parse error's own text can quote the request body; for those only the kind is logged.
  const line = { t: new Date().toISOString(), evt: 'http.error', status, type: err?.type ?? err?.name ?? 'Error', path: req.path };
  if (!known) { line.msg = String(err?.message ?? '').slice(0, 200); line.stack = String(err?.stack ?? '').slice(0, 500); }
  process.stderr.write(JSON.stringify(line) + '\n');
  res.status(status).json({ jsonrpc: '2.0', id: null, error: { code, message } });
}
