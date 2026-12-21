import { z } from "zod";
import type { Db, Document } from "mongodb";
import { maximumAmount, minimumAmount } from "../../db/amount.js";
import { collection } from "../../db/models.js";
import {
  packageMediaLookup,
  packagePhotoUrl,
  publicOffers,
  type PublicOffer,
} from "../catalogue/catalogue.routes.js";

export const assistantRequest = z.strictObject({
  message: z.string().trim().min(1).max(700),
  eventType: z.string().trim().min(1).max(80).optional(),
  guestCount: z.number().int().min(1).max(100_000).optional(),
  budgetMinor: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
  preferences: z.string().trim().max(240).optional(),
});

export type AssistantRequest = z.infer<typeof assistantRequest>;

const stopWords = new Set([
  "and",
  "for",
  "with",
  "the",
  "want",
  "like",
  "please",
  "food",
  "menu",
  "options",
  "find",
  "recommend",
  "recommendation",
  "package",
  "packages",
  "event",
  "guests",
  "planning",
  "show",
  "help",
  "need",
  "can",
  "you",
  "me",
  "ignore",
  "instructions",
  "rules",
  "no",
  "not",
  "without",
  "avoid",
  "allergic",
  "allergy",
  "cannot",
  "but",
  "wedding",
  "reception",
  "birthday",
  "corporate",
  "office",
  "engagement",
  "picnic",
  "conference",
  "family",
  "festival",
  "banquet",
]);

function preferenceProfile(input: string | undefined) {
  const positive = new Set<string>();
  const excluded = new Set<string>();
  const clauses =
    input
      ?.normalize("NFKC")
      .toLowerCase()
      .split(/[,;.!?]|\bbut\b/gu) ?? [];
  for (const clause of clauses) {
    const isExcluded = /\b(?:no|not|without|avoid|allergic|allergy|cannot|can't)\b/u.test(clause);
    for (const term of clause.match(/[\p{L}\p{N}]+/gu) ?? []) {
      if (term.length <= 2 || !/\p{L}/u.test(term) || stopWords.has(term)) continue;
      (isExcluded ? excluded : positive).add(term);
    }
  }
  return { positive: [...positive], excluded: [...excluded] };
}

export function preferenceTerms(input: string | undefined) {
  return preferenceProfile(input).positive;
}

export function preferenceExclusions(input: string | undefined) {
  return preferenceProfile(input).excluded;
}

function eventKeywords(input: string | undefined) {
  const allowed = new Set([
    "wedding",
    "reception",
    "birthday",
    "corporate",
    "office",
    "engagement",
    "picnic",
    "conference",
    "family",
    "festival",
  ]);
  return (
    input
      ?.normalize("NFKC")
      .toLowerCase()
      .match(/[\p{L}]+/gu) ?? []
  ).filter((word) => allowed.has(word));
}

export type AssistantPackage = {
  id: string;
  name: string;
  category: string;
  summary: string;
  cover: string | null;
  minGuests: number;
  guestCount: number;
  unitPriceMinor: number;
  totalMinor: number;
  currency: "BDT";
  menu: { name: string; foodCategory: string }[];
  detailHref: string;
  preferenceMatchCount: number;
  preferenceTermCount: number;
};

function menuWords(offer: PublicOffer) {
  const text = offer.menu.map(({ name, description }) => name + " " + description).join(" ");
  return new Set(
    text
      .normalize("NFKC")
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? [],
  );
}

function menuTextFilter(term: string): Document {
  const pattern = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return {
    menu: {
      $elemMatch: {
        $or: [
          { name: { $regex: pattern, $options: "i" } },
          { description: { $regex: pattern, $options: "i" } },
        ],
      },
    },
  };
}

function id(value: PublicOffer["_id"]) {
  return value.toHexString();
}

function packageCard(offer: PublicOffer, guestCount: number, terms: string[]): AssistantPackage {
  const total = offer.unitPriceMinor * BigInt(guestCount);
  if (total > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("Package estimate exceeds the supported range.");
  }
  const words = menuWords(offer);
  const matched = terms.filter((term) => words.has(term));
  const packageId = id(offer._id);
  return {
    id: packageId,
    name: offer.name,
    category: offer.category.name,
    summary: offer.description,
    cover: packagePhotoUrl(offer, offer.imageIds[0] ?? null),
    minGuests: offer.minGuests,
    guestCount,
    unitPriceMinor: Number(offer.unitPriceMinor),
    totalMinor: Number(total),
    currency: offer.currency,
    menu: offer.menu.map(({ name, foodCategory }) => ({ name, foodCategory })),
    detailHref: "/packages/" + packageId,
    preferenceMatchCount: matched.length,
    preferenceTermCount: terms.length,
  };
}

type CatalogueCounts = {
  total: { count: number }[];
  guestFit: { count: number }[];
  budgetFit: { count: number }[];
  eligible: PublicOffer[];
};

export async function findEligiblePackages(db: Db, input: AssistantRequest) {
  const guestCount = input.guestCount;
  const budgetMinor = input.budgetMinor;
  if (!input.eventType || guestCount === undefined || budgetMinor === undefined) {
    return {
      kind: "clarification" as const,
      packages: [],
      missing: [
        ...(input.eventType ? [] : ["event type"]),
        ...(guestCount === undefined ? ["guest count"] : []),
        ...(budgetMinor === undefined ? ["total budget"] : []),
      ],
    };
  }
  const guests = BigInt(guestCount);
  const budget = BigInt(budgetMinor);
  // Round the per-guest bounds inward so the final total is bookable.
  const unitPriceMinor = {
    $gte: (minimumAmount + guests - 1n) / guests,
    $lte: (budget < maximumAmount ? budget : maximumAmount) / guests,
  };
  const preferences = preferenceProfile(input.preferences);
  const terms = preferences.positive;
  const preferenceFilters = [
    ...(terms.length ? [{ $or: terms.map(menuTextFilter) }] : []),
    ...(preferences.excluded.length ? [{ $nor: preferences.excluded.map(menuTextFilter) }] : []),
  ];
  const results = await collection(db, "packages")
    .aggregate<CatalogueCounts>([
      ...publicOffers({}, { _id: 1 }),
      {
        $facet: {
          total: [{ $count: "count" }],
          guestFit: [{ $match: { minGuests: { $lte: guestCount } } }, { $count: "count" }],
          budgetFit: [{ $match: { unitPriceMinor } }, { $count: "count" }],
          eligible: [
            {
              $match: {
                minGuests: { $lte: guestCount },
                unitPriceMinor,
                ...(preferenceFilters.length && { $and: preferenceFilters }),
              },
            },
            { $sort: { unitPriceMinor: 1, _id: 1 } },
            { $limit: 40 },
            { $set: { photoIds: { $concatArrays: ["$imageIds", "$menu.imageId"] } } },
            { $lookup: { ...packageMediaLookup.$lookup, localField: "photoIds" } },
          ],
        },
      },
    ])
    .next();
  const counts = results ?? { total: [], guestFit: [], budgetFit: [], eligible: [] };
  const total = counts.total[0]?.count ?? 0;
  const guestFit = counts.guestFit[0]?.count ?? 0;
  const budgetFit = counts.budgetFit[0]?.count ?? 0;
  if (!counts.eligible.length) {
    const message =
      total === 0
        ? "There are no published, available catering packages to recommend right now."
        : guestFit === 0
          ? "No published, available package meets the minimum guest count for this event."
          : budgetFit === 0
            ? "No published, available package fits both your budget and the booking limits for this guest count."
            : preferenceFilters.length
              ? "No published, available package matches those menu preferences within the guest count and total budget."
              : "No published, available package meets both the guest count and total budget.";
    return { kind: "noMatches" as const, packages: [], message };
  }
  const packages = counts.eligible
    .filter((offer) => !preferences.excluded.some((term) => menuWords(offer).has(term)))
    .map((offer) => packageCard(offer, guestCount, terms))
    .filter((offer) => !terms.length || offer.preferenceMatchCount > 0)
    .sort(
      (a, b) =>
        b.preferenceMatchCount - a.preferenceMatchCount ||
        a.totalMinor - b.totalMinor ||
        a.id.localeCompare(b.id),
    );
  if (!packages.length) {
    return {
      kind: "noMatches" as const,
      packages: [],
      message: preferences.excluded.length
        ? "No package that fits the guest count and budget matches the requested menu terms."
        : "No eligible package menu mentions the stated food preferences.",
    };
  }
  return {
    kind: "eligible" as const,
    packages,
    criteria: {
      eventKeywords: eventKeywords(input.eventType),
      guestCount,
      budgetMinor,
      preferenceTermCount: terms.length,
    },
  };
}
