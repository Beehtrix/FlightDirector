// Errors the daemon answers a request with, instead of a 500.

/**
 * A request the daemon refuses, such as a path outside the folder or a name already taken: the
 * server answers it with `status` (400 unless a subclass says otherwise) and the message, in one
 * place (server.ts), so every route maps it the same way (#327).
 */
export class RequestError extends Error {
  readonly status: number = 400;
}

/** A refused request that conflicts with the state the daemon is in: a 409. */
export class ConflictError extends RequestError {
  override readonly status: number = 409;
}
