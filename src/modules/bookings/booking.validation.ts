import type { Request } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";

import { stages, payments } from "../../db/models.js";
import { localEventDay } from "../../db/bookings.js";
import { ApiError } from "../../middleware/error-handler.js";

export const eventTypes = [
  "Wedding",
  "Corporate",
  "Birthday",
  "Outdoor",
  "Family",
  "Other",
] as const;

export const createBooking = z.strictObject({
  // Keep the public string: the repository parses and fences the offer itself.
  packageId: z
    .string()
    .regex(/^[0-9a-fA-F]{24}$/)
    .transform((value) => value.toLowerCase()),
  packageVersion: z.int().positive(),
  eventType: z.enum(eventTypes),
  eventDate: z.iso
    .date()
    .refine((date) => date > localEventDay(), "Choose a date after today in Dhaka."),
  guestCount: z.int().min(1).max(2147483647),
  venue: z.string().trim().min(1).max(500),
  contact: z
    .string()
    .trim()
    .regex(/^\+?[0-9][0-9 ()-]{5,30}[0-9]$/, "Enter a valid contact number.")
    .refine((value) => {
      const digits = value.replace(/\D/g, "").length;
      return digits >= 7 && digits <= 15;
    }, "Use 7 to 15 digits."),
  specialRequirements: z.string().trim().max(2000).default(""),
});

export const decision = z.strictObject({
  decision: z.enum(["accept", "reject"]),
});

const stage = z.enum(["Preparation", "In Progress", "Completed"]);
// Keep existing API clients compatible with the documented manager contract.
export const progress = z.union([
  z.strictObject({ stage }),
  z.strictObject({ nextStatus: stage }).transform(({ nextStatus }) => ({ stage: nextStatus })),
]);

export const review = z.strictObject({
  rating: z.int().min(1).max(5),
  feedback: z.string().trim().min(1).max(2000),
  publishConsent: z.boolean().default(false),
});

export const bookingId = z
  .string()
  .regex(/^[0-9a-fA-F]{24}$/)
  .transform((value) => new ObjectId(value.toLowerCase()));

export const bookingFilters = z.strictObject({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(12),
  search: z.string().trim().max(100).optional(),
  eventDate: z.iso.date().optional(),
  bookingStatus: z.enum(stages).optional(),
  paymentStatus: z.enum(payments).optional(),
  view: z.enum(["requests", "events", "calendar"]).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  awaitingPayment: z
    .enum(["true", "false"])
    .transform((value) => value === "true")
    .optional(),
});

export const emptyBody = z.strictObject({}).optional();

export type BookingFilters = z.infer<typeof bookingFilters>;

export function parse<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const result = schema.safeParse(value);
  if (!result.success) throw validationError(result.error);
  return result.data;
}

export function validationError(error: z.ZodError) {
  const fields: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = issue.path.join(".") || "body";
    (fields[key] ??= []).push(issue.message);
  }
  // Surface the same stable code whether the boundary or the repository
  // rejects the event date.
  const paths = new Set(error.issues.map((issue) => String(issue.path[0])));
  const code =
    paths.size === 1 && paths.has("eventDate") ? "INVALID_EVENT_DATE" : "VALIDATION_FAILED";
  return new ApiError(422, code, "Check the highlighted fields and try again.", fields);
}

export function idempotencyKey(req: Request) {
  const key = req.get("Idempotency-Key");
  if (!key) throw new ApiError(428, "IDEMPOTENCY_REQUIRED", "Send an Idempotency-Key.");
  if (key.length > 128 || !/^[\w.:-]+$/.test(key)) {
    throw new ApiError(400, "INVALID_IDEMPOTENCY_KEY", "Invalid Idempotency-Key.");
  }
  return key;
}

export function expectedVersion(req: Request) {
  const header = req.get("If-Match");
  if (!header) throw new ApiError(428, "VERSION_REQUIRED", "Send the current version in If-Match.");
  const match = /^"([1-9]\d{0,9})"$/.exec(header);
  if (!match) {
    throw new ApiError(400, "INVALID_VERSION", "If-Match must be a quoted version number.");
  }
  return Number(match[1]);
}
