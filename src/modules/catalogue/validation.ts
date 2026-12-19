import { ObjectId } from "mongodb";
import { z } from "zod";
import { cleanName, normalizeName } from "../../db/names.js";
import { ApiError } from "../../middleware/error-handler.js";

export const objectId = z
  .string()
  .regex(/^[a-f\d]{24}$/i)
  .transform((value) => new ObjectId(value));

export const catalogueName = z
  .string()
  .transform(cleanName)
  .pipe(
    z
      .string()
      .min(1)
      .max(160)
      .regex(/[\p{L}\p{N}]/u)
      .refine((name) => normalizeName(name).length <= 160),
  );

export function expectedVersion(header?: string) {
  if (header === undefined) {
    throw new ApiError(428, "VERSION_REQUIRED", "Send the current version in If-Match.");
  }
  const match = /^"([1-9]\d{0,9})"$/.exec(header);
  if (!match || Number(match[1]) > 2147483647) {
    throw new ApiError(400, "INVALID_VERSION", "If-Match must be a quoted version number.");
  }
  return Number(match[1]);
}
