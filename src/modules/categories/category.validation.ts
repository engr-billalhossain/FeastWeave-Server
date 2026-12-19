import { z } from "zod";
import { categorySlug, slugPattern } from "../../db/names.js";
import { ApiError } from "../../middleware/error-handler.js";
import { catalogueName, objectId as id } from "../catalogue/validation.js";

const slug = z.string().normalize("NFKC").trim().toLowerCase().max(160).regex(slugPattern);
const icon = z.enum([
  "utensils",
  "soup",
  "cake",
  "heart",
  "briefcase-business",
  "trees",
  "users",
  "chef-hat",
  "coffee",
  "cooking-pot",
  "party-popper",
  "leaf",
]);
const fields = z.strictObject({
  name: catalogueName,
  description: z.string().trim().min(1).max(1000),
  slug: slug.optional(),
  icon: icon.nullable().optional(),
  imageId: id.nullable().optional(),
  active: z.boolean().optional(),
});

export const createCategory = fields
  .transform((input) => ({
    ...input,
    slug: input.slug ?? categorySlug(input.name),
    icon: input.icon ?? null,
    imageId: input.imageId ?? null,
    active: input.active ?? true,
  }))
  .refine((input) => slug.safeParse(input.slug).success, "Provide a valid category slug.");

export const patchCategory = fields.partial().refine((input) => Object.keys(input).length > 0);
export type CategoryInput = z.infer<typeof createCategory>;

export function categoryId(value: unknown) {
  const parsed = id.safeParse(value);
  if (!parsed.success) throw new ApiError(400, "INVALID_ID", "Invalid category ID.");
  return parsed.data;
}

export function categoryKey(value: unknown) {
  const parsed = z.union([id, slug]).safeParse(value);
  if (!parsed.success)
    throw new ApiError(400, "INVALID_CATEGORY_KEY", "Invalid category ID or slug.");
  return parsed.data;
}
