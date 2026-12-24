/** `key` names a message in public/i18n.mjs, so the browser shows it in its language. */
export class HttpError extends Error {
  constructor(status, key) { super(key); this.status = status; this.key = key; }
}
export const fail = (status, key) => { throw new HttpError(status, key); };
