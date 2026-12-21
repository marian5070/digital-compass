// The last middleware of a site server (not JSON-RPC): a short plain-text answer, never a stack
// trace, whatever NODE_ENV says. Same reason as in the MCP servers: Express's own fallback prints
// the stack unless NODE_ENV is "production".
const TEXT = { 400: 'Bad Request', 403: 'Forbidden', 413: 'Payload Too Large', 415: 'Unsupported Media Type' };
const BODY_STATUS = { 'entity.parse.failed': 400, 'entity.too.large': 413, 'entity.verify.failed': 403, 'request.aborted': 400, 'request.size.invalid': 400, 'parameters.too.many': 413, 'charset.unsupported': 415, 'encoding.unsupported': 415 };

export function finalErrorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);
  const claimed = Number(err?.status ?? err?.statusCode);
  const status = BODY_STATUS[err?.type] ?? (Number.isInteger(claimed) && claimed >= 400 && claimed <= 599 ? claimed : 500);
  const line = { t: new Date().toISOString(), evt: 'http.error', status, type: err?.type ?? err?.name ?? 'Error', path: req.path };
  if (!(err?.type in BODY_STATUS)) { line.msg = String(err?.message ?? '').slice(0, 200); line.stack = String(err?.stack ?? '').slice(0, 500); }
  process.stderr.write(JSON.stringify(line) + '\n');
  res.status(status).type('text/plain').send(TEXT[status] ?? (status >= 500 ? 'Internal Server Error' : 'Bad Request'));
}
