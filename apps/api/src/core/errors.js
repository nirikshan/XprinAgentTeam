export class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code || 'error';
  }
}
export const badRequest = (m) => new HttpError(400, m, 'bad_request');
export const unauthorized = (m = 'Unauthorized') => new HttpError(401, m, 'unauthorized');
export const forbidden = (m = 'Forbidden') => new HttpError(403, m, 'forbidden');
export const notFound = (m = 'Not found') => new HttpError(404, m, 'not_found');
export const conflict = (m) => new HttpError(409, m, 'conflict');
export const paymentRequired = (m) => new HttpError(402, m, 'insufficient_credits');

/** Wrap an async route handler so rejections hit the error middleware. */
export const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export function errorMiddleware(err, req, res, _next) {
  const status = err.status || 500;
  if (status >= 500) console.error('[api:error]', err);
  res.status(status).json({ error: { code: err.code || 'internal', message: err.message } });
}
