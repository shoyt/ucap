// A bounded public error; no request values or internal exception details.
export class Problem extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
  ) {
    super(code);
  }
}
