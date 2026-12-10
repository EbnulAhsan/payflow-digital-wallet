import { HttpException } from '@nestjs/common';

/** RFC 9457 body pieces; ProblemDetailsFilter adds type, status and requestId. */
export interface ProblemBody {
  code: string;
  title: string;
  detail: string;
  // Field messages, shown as `errors`.
  message?: string[];
}

export function problem(
  status: number,
  code: string,
  title: string,
  detail: string,
  message?: string[],
): HttpException {
  const body: ProblemBody = { code, title, detail };
  if (message) body.message = message;
  return new HttpException(body, status);
}
