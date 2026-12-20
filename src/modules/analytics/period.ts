import type { Document } from "mongodb";
import { z } from "zod";

export const timeZone = "Asia/Dhaka";

export const periodSchema = z
  .strictObject({
    dateFrom: z.iso.date().optional(),
    dateTo: z.iso.date().optional(),
  })
  .refine(({ dateFrom, dateTo }) => !dateFrom || !dateTo || dateFrom <= dateTo);

export type Period = z.infer<typeof periodSchema>;

// Keep both comparisons on BSON instants. MongoDB resolves local midnights and
// adds a calendar day in the same zone used for the month buckets.
export function withinPeriod(field: string, { dateFrom, dateTo }: Period): Document {
  const midnight = (day: string) => ({
    $dateFromString: { dateString: day, format: "%Y-%m-%d", timezone: timeZone },
  });
  if (!dateFrom && !dateTo) return {};
  const conditions = [];
  if (dateFrom) conditions.push({ $gte: [field, midnight(dateFrom)] });
  if (dateTo) {
    const end = {
      $dateAdd: { startDate: midnight(dateTo), unit: "day", amount: 1, timezone: timeZone },
    };
    conditions.push({ $lt: [field, end] });
  }
  return { $expr: { $and: conditions } };
}

export function monthOf(field: string) {
  return { $dateToString: { date: field, format: "%Y-%m", timezone: timeZone } };
}
