import type { ErrorRequestHandler, RequestHandler } from "express";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields?: Record<string, string[]>,
  ) {
    super(message);
  }
}

export const notFound: RequestHandler = (_req, _res, next) => {
  next(new ApiError(404, "NOT_FOUND", "Route not found."));
};

function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;

  // Body parser errors can contain the raw request. Only return known, safe messages.
  if (error instanceof Error && "type" in error) {
    switch (error.type) {
      case "entity.parse.failed":
      case "request.size.invalid":
        return new ApiError(400, "INVALID_BODY", "Invalid request body.");
      case "parameters.too.many":
      case "entity.too.large":
        return new ApiError(413, "PAYLOAD_TOO_LARGE", "Request body is too large.");
      case "charset.unsupported":
      case "encoding.unsupported":
        return new ApiError(415, "UNSUPPORTED_ENCODING", "Unsupported request encoding.");
    }
  }

  return new ApiError(500, "INTERNAL_ERROR", "An unexpected error occurred.");
}

export const errorHandler: ErrorRequestHandler = (err: unknown, _req, res, next) => {
  if (res.headersSent) return next(err);

  const { status, code, message, fields } = toApiError(err);
  res.status(status).json({
    error: { code, message, requestId: res.getHeader("X-Request-Id"), ...(fields && { fields }) },
  });
};
