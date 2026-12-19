import { z } from "zod";
import { ApiError } from "../../middleware/error-handler.js";
import { catalogueName, objectId } from "../catalogue/validation.js";

const visibility = z.enum(["Public", "Hidden"]);
const flag = z.enum(["true", "false"]).transform((value) => value === "true");
const integer = z
  .string()
  .regex(/^\d{1,16}$/)
  .transform(Number)
  .pipe(z.int().nonnegative());
const filters = {
  categoryId: objectId.optional(),
  featured: flag.optional(),
  q: z
    .string()
    .max(160)
    .trim()
    .refine((value) => !value.includes("\0"))
    .optional(),
  page: integer.pipe(z.number().min(1).max(1_000_000)).default(1),
  pageSize: integer.pipe(z.number().min(1).max(50)).default(12),
};

export const publicSearch = z
  .strictObject({
    ...filters,
    minPriceMinor: integer.optional(),
    maxPriceMinor: integer.optional(),
    sort: z.enum(["priceAsc", "priceDesc"]).optional(),
  })
  .refine(
    ({ minPriceMinor, maxPriceMinor }) => (minPriceMinor ?? 0) <= (maxPriceMinor ?? Infinity),
  );

export const managedSearch = z.strictObject({
  ...filters,
  managerId: objectId.optional(),
  visibility: visibility.optional(),
  available: flag.optional(),
  archived: flag.default(false),
});

const item = z.strictObject({
  itemId: objectId.optional(),
  name: z.string().trim().min(1).max(160),
  description: z.string().trim().min(1).max(500),
  foodCategory: z.string().trim().min(1).max(80),
  imageId: objectId.nullable().default(null),
});

const fields = z.strictObject({
  name: catalogueName,
  description: z.string().trim().min(1).max(3000),
  categoryId: objectId,
  imageIds: z
    .array(objectId)
    .min(1)
    .max(12)
    .refine((ids) => new Set(ids.map(String)).size === ids.length),
  unitPriceMinor: z
    .int()
    .positive()
    .transform((price) => BigInt(price)),
  minGuests: z.int().min(1).max(2147483647),
  menu: z.array(item).min(1).max(100),
  additionalInfo: z.string().trim().max(2000),
  available: z.boolean(),
  visibility,
});

export const createPackage = fields.extend({
  additionalInfo: fields.shape.additionalInfo.default(""),
  available: fields.shape.available.default(true),
  visibility: visibility.default("Hidden"),
});
export const patchPackage = fields.partial().refine((input) => Object.keys(input).length > 0);

export type PackageInput = z.infer<typeof createPackage>;
export type ManagedSearch = z.infer<typeof managedSearch>;
export type PublicSearch = z.infer<typeof publicSearch>;

export function packageId(value: unknown) {
  const parsed = objectId.safeParse(value);
  if (!parsed.success) throw new ApiError(400, "INVALID_ID", "Invalid package ID.");
  return parsed.data;
}

export function parsePackage<T>(schema: z.ZodType<T>, body: unknown) {
  const result = schema.safeParse(body);
  if (!result.success) {
    const path = result.error.issues[0]?.path.join(".");
    throw new ApiError(
      422,
      "INVALID_PACKAGE",
      path
        ? "Invalid package field " + path + "."
        : "Check the package fields and remove unsupported values.",
    );
  }
  return result.data;
}
