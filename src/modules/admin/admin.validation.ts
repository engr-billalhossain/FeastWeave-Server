import { z } from "zod";
import { payments, stages } from "../../db/models.js";
import { catalogueName, objectId } from "../catalogue/validation.js";

const page = z
  .string()
  .regex(/^\d{1,7}$/)
  .transform(Number)
  .pipe(z.int().min(1).max(1_000_000));
const pageSize = z
  .string()
  .regex(/^\d{1,2}$/)
  .transform(Number)
  .pipe(z.int().min(1).max(50));
const flag = z.enum(["true", "false"]).transform((value) => value === "true");
const reason = z.string().trim().min(3).max(1000);

export const userFilters = z.strictObject({
  role: z.enum(["Customer", "Manager", "Admin"]).optional(),
  active: flag.optional(),
  search: z.string().trim().max(100).optional(),
  page: page.default(1),
  pageSize: pageSize.default(12),
});

export const bookingFilters = z.strictObject({
  search: z.string().trim().max(100).optional(),
  managerId: objectId.optional(),
  eventDate: z.iso.date().optional(),
  bookingStatus: z.enum(stages).optional(),
  paymentStatus: z.enum(payments).optional(),
  awaitingPayment: flag.optional(),
  page: page.default(1),
  pageSize: pageSize.default(12),
});

export const issueFilters = z.strictObject({
  bookingId: objectId.optional(),
  status: z.enum(["Open", "Investigating", "Resolved", "Dismissed"]).optional(),
  page: page.default(1),
  pageSize: pageSize.default(12),
});

export const promotion = z
  .strictObject({
    role: z.enum(["Customer", "Manager", "Admin"]),
    reason,
    business: z
      .strictObject({
        name: z.string().trim().min(2).max(160),
        description: z.string().trim().min(1).max(3000),
        phone: z.string().trim().min(1).max(32),
        address: z.string().trim().min(1).max(500),
      })
      .optional(),
  })
  .refine((value) => value.role !== "Manager" || value.business, {
    path: ["business"],
    message: "Business details are required when authorizing a manager.",
  });

export const managerAccess = z
  .strictObject({
    active: z.boolean().optional(),
    authorized: z.boolean().optional(),
    reason,
  })
  .refine((value) => value.active !== undefined || value.authorized !== undefined);

export const moderation = z
  .strictObject({
    visibility: z.enum(["Public", "Hidden"]).optional(),
    moderation: z.enum(["Allowed", "Blocked"]).optional(),
    featured: z.boolean().optional(),
    correction: z
      .strictObject({
        name: catalogueName,
        description: z.string().trim().min(1).max(3000),
        additionalInfo: z.string().trim().max(2000),
        menu: z
          .array(
            z.strictObject({
              itemId: objectId,
              name: z.string().trim().min(1).max(160),
              description: z.string().trim().min(1).max(500),
              foodCategory: z.string().trim().min(1).max(80),
            }),
          )
          .min(1)
          .max(100),
      })
      .optional(),
    archived: z.literal(true).optional(),
    reason,
  })
  .refine(
    (value) =>
      value.visibility !== undefined ||
      value.moderation !== undefined ||
      value.featured !== undefined ||
      value.correction !== undefined ||
      value.archived !== undefined,
  );

export const createIssue = z.strictObject({
  type: z.enum(["Customer report", "Suspicious activity"]),
  reason,
});

export const updateIssue = z
  .strictObject({
    status: z.enum(["Open", "Investigating", "Resolved", "Dismissed"]).optional(),
    notes: z.string().trim().max(2000).optional(),
    resolution: z.string().trim().max(1000).nullable().optional(),
  })
  .refine(
    (value) =>
      value.status !== undefined || value.notes !== undefined || value.resolution !== undefined,
  );

export const issueId = objectId;
export const recordId = objectId;
