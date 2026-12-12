export class HttpError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(statusCode: number, message: string, code = "ERROR", public readonly blockers?: { kind: string; count: number; id?: string; name?: string }[]) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}
