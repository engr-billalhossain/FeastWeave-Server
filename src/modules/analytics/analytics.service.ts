import type { ClientSession, Db, Document } from "mongodb";

import { localEventDay } from "../../db/bookings.js";
import { atomic } from "../../db/connection.js";
import { collection, stages, type Profile, type Stage } from "../../db/models.js";
import { scope } from "../bookings/booking.service.js";
import { monthOf, timeZone, withinPeriod, type Period } from "./period.js";

type Receipts = {
  grossReceivedMinor: string;
  refundedMinor: string;
  netMinor: string;
  successfulCount: number;
};
type Balance = { outstandingCount: number; outstandingMinor: string };
type MonthlyReceipts = Receipts & { month: string };
type MonthlyBookings = { month: string; bookingCount: number };
type BookingRow = {
  id: string;
  reference: string;
  packageName: string;
  eventDate: string;
  bookingStatus: Stage;
  paymentStatus: string;
};
type Ranking = { id: string; name: string; count: number };
type BookingReport = {
  total: { count: number }[];
  distribution: { _id: Stage; count: number }[];
  monthly: MonthlyBookings[];
  outstanding: Balance[];
  recent: BookingRow[];
  nextEvent?: BookingRow[];
  popularPackages?: Ranking[];
  byManager?: Ranking[];
};

const zeroReceipts: Receipts = {
  grossReceivedMinor: "0",
  refundedMinor: "0",
  netMinor: "0",
  successfulCount: 0,
};
const zeroBalance: Balance = { outstandingCount: 0, outstandingMinor: "0" };
const outstanding = [
  {
    $match: {
      bookingStatus: { $in: ["Awaiting Payment", "Confirmed", "Completed"] },
      paymentStatus: { $in: ["Pending", "Failed"] },
    },
  },
  {
    $group: {
      _id: null,
      outstandingCount: { $sum: 1 },
      outstandingMinor: { $sum: { $toDecimal: "$snapshot.totalMinor" } },
    },
  },
  {
    $project: { _id: 0, outstandingCount: 1, outstandingMinor: { $toString: "$outstandingMinor" } },
  },
];

const receiptFields = {
  _id: 0,
  successfulCount: 1,
  grossReceivedMinor: { $toString: "$gross" },
  refundedMinor: { $toString: "$refunds" },
  netMinor: { $toString: { $subtract: ["$gross", "$refunds"] } },
};

async function receipts(db: Db, session: ClientSession, profile: Profile, period: Period) {
  // one_lifetime_settlement is unique by bookingId, including after a refund.
  // A failed attempt can also have a verifiedAt, so the timestamp alone is insufficient.
  const dates =
    period.dateFrom || period.dateTo
      ? {
          $or: [
            withinPeriod("$verifiedAt", period),
            { status: "Refunded", ...withinPeriod("$refundedAt", period) },
          ],
        }
      : {};
  const result = await collection(db, "transactions")
    .aggregate<{
      totals: Receipts[];
      monthly: MonthlyReceipts[];
    }>(
      [
        {
          $match: {
            ...scope(profile),
            everSettled: true,
            verifiedAt: { $type: "date" },
            status: { $in: ["Paid", "Refunded"] },
            ...dates,
          },
        },
        // A reversal can fall inside the period even when its original payment does not.
        {
          $project: {
            events: [
              {
                at: "$verifiedAt",
                gross: { $toDecimal: "$amountMinor" },
                refunds: 0,
                successes: 1,
              },
              {
                at: "$refundedAt",
                gross: 0,
                refunds: { $toDecimal: "$amountMinor" },
                successes: 0,
              },
            ],
          },
        },
        { $unwind: "$events" },
        { $match: { "events.at": { $type: "date" }, ...withinPeriod("$events.at", period) } },
        {
          $group: {
            _id: monthOf("$events.at"),
            gross: { $sum: "$events.gross" },
            refunds: { $sum: "$events.refunds" },
            successfulCount: { $sum: "$events.successes" },
          },
        },
        {
          $facet: {
            monthly: [{ $project: { ...receiptFields, month: "$_id" } }],
            totals: [
              {
                $group: {
                  _id: null,
                  gross: { $sum: "$gross" },
                  refunds: { $sum: "$refunds" },
                  successfulCount: { $sum: "$successfulCount" },
                },
              },
              { $project: receiptFields },
            ],
          },
        },
      ],
      { session },
    )
    .next();
  return { totals: result?.totals[0] ?? zeroReceipts, monthly: result?.monthly ?? [] };
}

const bookingRow = {
  $project: {
    _id: 0,
    id: { $toString: "$_id" },
    reference: 1,
    packageName: "$snapshot.name",
    eventDate: 1,
    bookingStatus: 1,
    paymentStatus: 1,
  },
};

function ranking(id: string, label: string): Document[] {
  return [
    { $group: { _id: id, name: { $first: label }, count: { $sum: 1 } } },
    { $sort: { count: -1, _id: 1 } },
    { $project: { _id: 0, id: { $toString: "$_id" }, name: 1, count: 1 } },
  ];
}

async function bookings(db: Db, session: ClientSession, profile: Profile, period: Period) {
  const facets: Record<string, Document[]> = {
    total: [{ $count: "count" }],
    distribution: [{ $group: { _id: "$bookingStatus", count: { $sum: 1 } } }],
    monthly: [
      { $group: { _id: monthOf("$createdAt"), bookingCount: { $sum: 1 } } },
      { $project: { _id: 0, month: "$_id", bookingCount: 1 } },
    ],
    outstanding,
    recent: [{ $limit: 5 }, bookingRow],
  };
  if (profile.role === "Customer") {
    facets.nextEvent = [
      {
        $match: {
          eventDate: { $gte: localEventDay() },
          bookingStatus: { $in: ["Confirmed", "Preparation", "In Progress"] },
        },
      },
      { $sort: { eventDate: 1, _id: 1 } },
      { $limit: 1 },
      bookingRow,
    ];
  } else {
    facets.popularPackages = [
      {
        $match: {
          // Acceptance now precedes payment. Only verified transactions contribute to revenue.
          bookingStatus: {
            $in: ["Awaiting Payment", "Confirmed", "Preparation", "In Progress", "Completed"],
          },
        },
      },
      ...ranking("$packageId", "$snapshot.name"),
      { $limit: 5 },
    ];
    if (profile.role === "Admin")
      facets.byManager = ranking("$managerId", "$snapshot.businessName");
  }
  const report = await collection(db, "bookings")
    .aggregate<BookingReport>(
      [
        { $match: { ...scope(profile), ...withinPeriod("$createdAt", period) } },
        // Gives recent rows and the latest historical label per immutable ID.
        { $sort: { createdAt: -1, _id: -1 } },
        { $facet: facets },
      ],
      { session },
    )
    .next();
  if (!report) throw new Error("Missing booking facets.");
  return report;
}

// Align the two already aggregated series and fill calendar gaps without reading raw records.
function calendar(period: Period, bookings: MonthlyBookings[], payments: MonthlyReceipts[]) {
  const counts = new Map(bookings.map((row) => [row.month, row.bookingCount]));
  const amounts = new Map(payments.map((row) => [row.month, row]));
  const months = [...new Set([...counts.keys(), ...amounts.keys()])].sort();
  if (!months.length) return [];
  const first = period.dateFrom?.slice(0, 7) ?? months[0]!;
  const last = period.dateTo?.slice(0, 7) ?? months[months.length - 1]!;
  const row = (month: string) => ({
    month,
    bookingCount: counts.get(month) ?? 0,
    ...(amounts.get(month) ?? zeroReceipts),
  });
  const cursor = new Date(first + "-01T00:00:00Z");
  const end = new Date(last + "-01T00:00:00Z");
  const span =
    (end.getUTCFullYear() - cursor.getUTCFullYear()) * 12 +
    end.getUTCMonth() -
    cursor.getUTCMonth() +
    1;
  // Wide or open-ended user filters must not generate thousands of empty chart points.
  if (span > 120) return months.map(row);
  return Array.from({ length: span }, () => {
    const entry = row(cursor.toISOString().slice(0, 7));
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    return entry;
  });
}

function metadata(profile: Profile, period: Period) {
  return {
    scope: profile.role,
    userId: profile.userId,
    currency: "BDT",
    timeZone,
    dateFrom: period.dateFrom ?? null,
    dateTo: period.dateTo ?? null,
  };
}

export function paymentSummary(db: Db, profile: Profile, period: Period = {}) {
  return atomic(db, async (session) => {
    const money = await receipts(db, session, profile, period);
    const balance = await collection(db, "bookings")
      .aggregate<Balance>(
        [{ $match: { ...scope(profile), ...withinPeriod("$createdAt", period) } }, ...outstanding],
        { session },
      )
      .next();
    return { ...metadata(profile, period), ...money.totals, ...(balance ?? zeroBalance) };
  });
}

export function overview(db: Db, profile: Profile, period: Period = {}) {
  // Read a common snapshot so a concurrent checkout cannot be both received and outstanding.
  return atomic(db, async (session) => {
    const activity = await bookings(db, session, profile, period);
    const money = await receipts(db, session, profile, period);
    const counts = new Map(activity.distribution.map((row) => [row._id, row.count]));
    const common = {
      ...metadata(profile, period),
      bookingCount: activity.total[0]?.count ?? 0,
      statusCounts: Object.fromEntries(stages.map((stage) => [stage, counts.get(stage) ?? 0])),
      ...money.totals,
      ...(activity.outstanding[0] ?? zeroBalance),
      monthly: calendar(period, activity.monthly, money.monthly),
      recent: activity.recent,
    };
    if (profile.role === "Customer")
      return { ...common, nextEvent: activity.nextEvent?.[0] ?? null };

    const packageCount = await collection(db, "packages").countDocuments(
      { ...scope(profile), archivedAt: null },
      { session },
    );
    const business = { ...common, packageCount, popularPackages: activity.popularPackages };
    if (profile.role === "Manager") return business;

    const roles = await collection(db, "profiles")
      .aggregate<{ _id: string; count: number }>(
        [
          { $match: { role: { $in: ["Customer", "Manager"] } } },
          { $group: { _id: "$role", count: { $sum: 1 } } },
        ],
        { session },
      )
      .toArray();
    const totals = new Map(roles.map((row) => [row._id, row.count]));
    return {
      ...business,
      byManager: activity.byManager,
      customerCount: totals.get("Customer") ?? 0,
      managerCount: totals.get("Manager") ?? 0,
    };
  });
}
