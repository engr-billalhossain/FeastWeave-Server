import { ObjectId, type ClientSession, type Db, type Document } from "mongodb";
import { z } from "zod";
import { atomic } from "../../db/connection.js";
import { collection, type AuditLog, type BookingIssue, type Profile } from "../../db/models.js";
import { normalizeName } from "../../db/names.js";
import { ApiError } from "../../middleware/error-handler.js";
import { expireSessions } from "../auth/identity.js";
import { bookingView } from "../bookings/booking.service.js";
import type {
  bookingFilters,
  issueFilters,
  managerAccess,
  moderation,
  promotion,
  updateIssue as updateIssueSchema,
  userFilters,
} from "./admin.validation.js";

const guardId = new ObjectId("000000000000000000000001");
export type AdminContext = { actorId: ObjectId; requestId: string };
type UserFilters = z.infer<typeof userFilters>;
type BookingFilters = z.infer<typeof bookingFilters>;
type IssueFilters = z.infer<typeof issueFilters>;
type Promotion = z.infer<typeof promotion>;
type ManagerAccess = z.infer<typeof managerAccess>;
type Moderation = z.infer<typeof moderation>;
type UpdateIssue = z.infer<typeof updateIssueSchema>;

async function serializeAdminChanges(db: Db, session: ClientSession) {
  const result = await collection(db, "adminGuards").updateOne(
    { _id: guardId },
    { $inc: { version: 1 } },
    { session },
  );
  if (!result.matchedCount) throw new Error("Admin write guard is not initialized.");
}

function audit(
  db: Db,
  session: ClientSession,
  context: AdminContext,
  resourceType: string,
  resourceId: ObjectId,
  action: string,
  reason: string,
) {
  const log: AuditLog = {
    _id: new ObjectId(),
    ...context,
    resourceType,
    resourceId,
    action,
    outcome: "success",
    reason,
    createdAt: new Date(),
  };
  return collection(db, "auditLogs").insertOne(log, { session });
}

type DirectoryEntry = {
  id: string;
  role: Profile["role"];
  active: boolean;
  version: number;
  createdAt: Date;
  user: { id: string; name: string; email: string; image: string | null } | null;
  business: {
    id: string;
    name: string;
    description: string;
    phone: string;
    address: string;
    authorized: boolean;
  } | null;
  packageCount: number;
  bookingCount: number;
};

// Match Better Auth's BSON identity representation without bringing credentials,
// sessions or unrelated provider fields into the directory.
const identityStages = [
  {
    $set: {
      identityId: { $convert: { input: "$userId", to: "objectId", onError: null, onNull: null } },
    },
  },
  {
    $lookup: {
      from: "user",
      localField: "identityId",
      foreignField: "_id",
      as: "identity",
      pipeline: [
        {
          $project: {
            _id: 0,
            id: { $toString: "$_id" },
            name: 1,
            email: 1,
            image: { $ifNull: ["$image", null] },
          },
        },
      ],
    },
  },
  { $set: { user: { $ifNull: [{ $first: "$identity" }, null] } } },
  { $unset: ["identity", "identityId"] },
];

function relatedCount(
  from: "packages" | "bookings",
  foreignField: "customerId" | "managerId",
  as: string,
) {
  return {
    $lookup: {
      from,
      localField: "_id",
      foreignField,
      as,
      pipeline: [
        ...(from === "packages" ? [{ $match: { archivedAt: null } }] : []),
        { $count: "n" },
      ],
    },
  };
}

export async function listUsers(db: Db, filters: UserFilters, id?: ObjectId) {
  const query: Document = {};
  if (id) query._id = id;
  if (filters.role) query.role = filters.role;
  if (filters.active !== undefined) query.active = filters.active;
  const term = normalizeName(filters.search ?? "");
  const literal = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replaceAll(" ", "\\s+");
  // Search needs identity before paging. Counts and business details are only
  // evaluated for the requested page, including in the search case.
  const result = await collection(db, "profiles")
    .aggregate<{ rows: DirectoryEntry[]; counts: { total: number }[] }>([
      { $match: query },
      { $sort: { createdAt: -1, _id: -1 } },
      ...(term
        ? [
            ...identityStages,
            {
              $match: {
                $expr: {
                  $regexMatch: {
                    input: { $ifNull: [{ $concat: ["$user.name", " ", "$user.email"] }, ""] },
                    regex: literal,
                    options: "i",
                  },
                },
              },
            },
          ]
        : []),
      {
        $facet: {
          counts: [{ $count: "total" }],
          rows: [
            { $skip: (filters.page - 1) * filters.pageSize },
            { $limit: filters.pageSize },
            ...(!term ? identityStages : []),
            {
              $lookup: {
                from: "businesses",
                localField: "_id",
                foreignField: "managerId",
                as: "business",
                pipeline: [
                  {
                    $project: {
                      _id: 0,
                      id: { $toString: "$_id" },
                      name: 1,
                      description: 1,
                      phone: 1,
                      address: 1,
                      authorized: 1,
                    },
                  },
                ],
              },
            },
            relatedCount("packages", "managerId", "packages"),
            relatedCount("bookings", "managerId", "bookings"),
            relatedCount("bookings", "customerId", "requests"),
            {
              $project: {
                _id: 0,
                id: { $toString: "$_id" },
                user: 1,
                role: 1,
                active: 1,
                version: 1,
                createdAt: 1,
                business: { $ifNull: [{ $first: "$business" }, null] },
                packageCount: {
                  $cond: [
                    { $eq: ["$role", "Manager"] },
                    { $ifNull: [{ $first: "$packages.n" }, 0] },
                    0,
                  ],
                },
                bookingCount: {
                  $cond: [
                    { $eq: ["$role", "Manager"] },
                    { $ifNull: [{ $first: "$bookings.n" }, 0] },
                    { $ifNull: [{ $first: "$requests.n" }, 0] },
                  ],
                },
              },
            },
          ],
        },
      },
    ])
    .next();
  const total = result?.counts[0]?.total ?? 0;
  return {
    data: result?.rows ?? [],
    meta: {
      page: filters.page,
      pageSize: filters.pageSize,
      total,
      totalPages: Math.ceil(total / filters.pageSize),
    },
  };
}

export async function getUser(db: Db, id: ObjectId) {
  const { data } = await listUsers(db, { page: 1, pageSize: 1 }, id);
  if (!data[0]) throw new ApiError(404, "NOT_FOUND", "Account not found.");
  return data[0];
}

async function requireNoCommitments(db: Db, session: ClientSession, current: Profile) {
  const id = current._id;
  const open = await collection(db, "bookings").findOne(
    {
      ...(current.role === "Customer" ? { customerId: id } : { managerId: id }),
      $or: [
        {
          bookingStatus: {
            $in: ["Pending", "Awaiting Payment", "Confirmed", "Preparation", "In Progress"],
          },
        },
        { bookingStatus: "Completed", paymentStatus: { $in: ["Pending", "Failed"] } },
        { reconciliationRequired: true },
      ],
    },
    { session, projection: { _id: 1 } },
  );
  if (open)
    throw new ApiError(
      409,
      "OPEN_COMMITMENTS",
      "Resolve open bookings and outstanding balances before changing roles.",
    );
}

// Operator-only first enrollment. Serialize with the same guard as role changes.
// Seed principals have no login, so they cannot serve as the initial operator.
export async function bootstrapAdmin(db: Db, userId: string) {
  if (!/^[a-f0-9]{24}$/.test(userId)) throw new Error("Expected a Better Auth user ID.");
  return atomic(db, async (session) => {
    await serializeAdminChanges(db, session);
    const profiles = collection(db, "profiles");
    if (await profiles.findOne({ role: "Admin", userId: { $not: /^dev:/ } }, { session }))
      throw new Error("Administrator already enrolled.");
    const user = await db
      .collection("user")
      .findOne(
        { _id: new ObjectId(userId), emailVerified: true },
        { session, projection: { _id: 1 } },
      );
    const current = await profiles.findOne({ userId, role: "Customer", active: true }, { session });
    if (!user || !current) throw new Error("Expected a verified active customer.");
    await requireNoCommitments(db, session, current);
    await profiles.updateOne(
      { _id: current._id },
      {
        $set: { role: "Admin", updatedAt: new Date() },
        $inc: { version: 1, authorizationVersion: 1 },
      },
      { session },
    );
    await expireSessions(db, session, userId);
    await audit(
      db,
      session,
      { actorId: current._id, requestId: "bootstrap-" + new ObjectId().toHexString() },
      "profile",
      current._id,
      "First administrator enrolled",
      "Database operator enrollment",
    );
  });
}

export async function updateUserRole(
  db: Db,
  context: AdminContext,
  id: ObjectId,
  input: Promotion,
  version: number,
) {
  return atomic(db, async (session) => {
    await serializeAdminChanges(db, session);
    const profiles = collection(db, "profiles");
    const current = await profiles.findOne({ _id: id }, { session });
    if (!current) throw new ApiError(404, "NOT_FOUND", "Account not found.");
    if (current.version !== version) {
      throw new ApiError(412, "STALE_VERSION", "This account changed. Reload and try again.");
    }
    if (!current.active && input.role !== "Customer") {
      throw new ApiError(409, "ACCOUNT_INACTIVE", "Activate the account before changing its role.");
    }
    if (current.role === input.role) {
      throw new ApiError(409, "ROLE_UNCHANGED", "This account already has that role.");
    }
    if (current.role === "Admin" && current.active && input.role !== "Admin") {
      const activeAdmins = await profiles.countDocuments(
        { role: "Admin", active: true },
        { session },
      );
      if (activeAdmins <= 1) {
        throw new ApiError(
          409,
          "LAST_ACTIVE_ADMIN",
          "At least one active administrator must remain.",
        );
      }
    }

    if (current.role === "Customer" || current.role === "Manager") {
      await requireNoCommitments(db, session, current);
    }
    const now = new Date();
    const businessCollection = collection(db, "businesses");
    const existingBusiness = await businessCollection.findOne({ managerId: id }, { session });
    if (input.role === "Manager") {
      if (!input.business) {
        throw new ApiError(
          422,
          "BUSINESS_REQUIRED",
          "Business details are required for a manager.",
        );
      }
      if (existingBusiness) {
        await businessCollection.updateOne(
          { _id: existingBusiness._id },
          {
            $set: {
              ...input.business,
              authorized: false,
              authorizedBy: context.actorId,
              updatedAt: now,
            },
            $inc: { version: 1 },
          },
          { session },
        );
      } else {
        await businessCollection.insertOne(
          {
            _id: new ObjectId(),
            managerId: id,
            ...input.business,
            imageId: null,
            authorized: false,
            authorizedBy: context.actorId,
            version: 1,
            createdAt: now,
            updatedAt: now,
          },
          { session },
        );
      }
    } else if (existingBusiness?.authorized) {
      await businessCollection.updateOne(
        { _id: existingBusiness._id },
        {
          $set: { authorized: false, authorizedBy: context.actorId, updatedAt: now },
          $inc: { version: 1 },
        },
        { session },
      );
    }

    const saved = await profiles.findOneAndUpdate(
      { _id: id, version },
      {
        $set: { role: input.role, updatedAt: now },
        $inc: { version: 1, authorizationVersion: 1 },
      },
      { session, returnDocument: "after" },
    );
    if (!saved)
      throw new ApiError(412, "STALE_VERSION", "This account changed. Reload and try again.");
    await expireSessions(db, session, current.userId);
    await audit(
      db,
      session,
      context,
      "profile",
      id,
      "Account role changed to " + input.role,
      input.reason,
    );
    return { version: saved.version, role: saved.role, active: saved.active };
  });
}

export function updateManagerAccess(
  db: Db,
  context: AdminContext,
  id: ObjectId,
  input: ManagerAccess,
  version: number,
) {
  return atomic(db, async (session) => {
    await serializeAdminChanges(db, session);
    const profiles = collection(db, "profiles");
    const current = await profiles.findOne({ _id: id, role: "Manager" }, { session });
    if (!current) throw new ApiError(404, "NOT_FOUND", "Catering manager not found.");
    if (current.version !== version) {
      throw new ApiError(412, "STALE_VERSION", "This manager changed. Reload and try again.");
    }
    if (input.active === false && current.active) {
      const openCommitments = await collection(db, "bookings").countDocuments(
        {
          managerId: id,
          $or: [
            {
              bookingStatus: {
                $in: ["Pending", "Awaiting Payment", "Confirmed", "Preparation", "In Progress"],
              },
            },
            { bookingStatus: "Completed", paymentStatus: { $in: ["Pending", "Failed"] } },
          ],
        },
        { session },
      );
      if (openCommitments) {
        throw new ApiError(
          409,
          "MANAGER_HAS_OPEN_BOOKINGS",
          "Resolve open bookings before deactivating this manager.",
        );
      }
    }
    if (input.authorized === true && (current.active !== true || input.active === false)) {
      throw new ApiError(
        409,
        "MANAGER_INACTIVE",
        "Activate the manager before authorizing the business.",
      );
    }
    const changes: Partial<ManagerAccess> = {};
    if (input.active !== undefined) changes.active = input.active;
    const profileUpdate = await profiles.findOneAndUpdate(
      { _id: id, role: "Manager", version },
      {
        $set: { ...changes, updatedAt: new Date() },
        $inc: {
          version: 1,
          ...(input.active !== undefined && input.active !== current.active
            ? { authorizationVersion: 1 }
            : {}),
        },
      },
      { session, returnDocument: "after" },
    );
    if (!profileUpdate)
      throw new ApiError(412, "STALE_VERSION", "This manager changed. Reload and try again.");

    if (input.authorized !== undefined) {
      const updatedBusiness = await collection(db, "businesses").findOneAndUpdate(
        { managerId: id },
        {
          $set: {
            authorized: input.authorized,
            authorizedBy: context.actorId,
            updatedAt: new Date(),
          },
          $inc: { version: 1 },
        },
        { session, returnDocument: "after" },
      );
      if (!updatedBusiness) {
        throw new ApiError(
          409,
          "BUSINESS_REQUIRED",
          "This manager does not have a business profile.",
        );
      }
    }
    if (current.active !== profileUpdate.active) await expireSessions(db, session, current.userId);
    const action = [
      input.active !== undefined
        ? input.active
          ? "Manager activated"
          : "Manager deactivated"
        : "",
      input.authorized !== undefined
        ? input.authorized
          ? "business authorized"
          : "business authorization revoked"
        : "",
    ]
      .filter(Boolean)
      .join("; ");
    await audit(db, session, context, "profile", id, action, input.reason);
    return { version: profileUpdate.version, active: profileUpdate.active };
  });
}

export async function listBookings(db: Db, filters: BookingFilters) {
  const query: Document = {};
  if (filters.managerId) query.managerId = filters.managerId;
  if (filters.eventDate) query.eventDate = filters.eventDate;
  if (filters.bookingStatus) query.bookingStatus = filters.bookingStatus;
  if (filters.paymentStatus) query.paymentStatus = filters.paymentStatus;
  if (filters.awaitingPayment) {
    const payableStatuses = ["Awaiting Payment", "Confirmed", "Completed"];
    if (
      (filters.bookingStatus && !payableStatuses.includes(filters.bookingStatus)) ||
      (filters.paymentStatus && !["Pending", "Failed"].includes(filters.paymentStatus))
    ) {
      throw new ApiError(422, "INVALID_FILTERS", "Choose accepted bookings with unpaid balances.");
    }
    query.bookingStatus = filters.bookingStatus ?? { $in: payableStatuses };
    query.paymentStatus = filters.paymentStatus ?? { $in: ["Pending", "Failed"] };
  }
  if (filters.search) {
    const literal = normalizeName(filters.search).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    query.$or = [
      { normalizedCustomerName: { $regex: literal } },
      { reference: { $regex: literal, $options: "i" } },
      { "snapshot.name": { $regex: literal, $options: "i" } },
    ];
  }
  const bookings = collection(db, "bookings");
  const [rows, total] = await Promise.all([
    bookings
      .find(query)
      .sort({ createdAt: -1, _id: -1 })
      .skip((filters.page - 1) * filters.pageSize)
      .limit(filters.pageSize)
      .toArray(),
    bookings.countDocuments(query),
  ]);
  return {
    data: rows.map(bookingView),
    meta: {
      page: filters.page,
      pageSize: filters.pageSize,
      total,
      totalPages: Math.ceil(total / filters.pageSize),
    },
  };
}

export async function createIssue(
  db: Db,
  context: AdminContext,
  bookingId: ObjectId,
  input: { type: BookingIssue["type"]; reason: string },
) {
  return atomic(db, async (session) => {
    const booking = await collection(db, "bookings").findOne({ _id: bookingId }, { session });
    if (!booking) throw new ApiError(404, "NOT_FOUND", "Booking not found.");
    const now = new Date();
    const issue: BookingIssue = {
      _id: new ObjectId(),
      bookingId,
      actorId: context.actorId,
      type: input.type,
      status: "Open",
      reason: input.reason,
      notes: "",
      resolution: null,
      history: [{ actorId: context.actorId, status: "Open", note: input.reason, at: now }],
      version: 1,
      createdAt: now,
      updatedAt: now,
    };
    await collection(db, "bookingIssues").insertOne(issue, { session });
    await audit(
      db,
      session,
      context,
      "bookingIssue",
      issue._id,
      "Booking issue opened",
      input.reason,
    );
    return issueView(issue);
  });
}

function issueView(issue: BookingIssue) {
  return {
    id: issue._id.toHexString(),
    bookingId: issue.bookingId.toHexString(),
    type: issue.type,
    status: issue.status,
    reason: issue.reason,
    notes: issue.notes,
    resolution: issue.resolution,
    version: issue.version,
    createdAt: issue.createdAt.toISOString(),
    updatedAt: issue.updatedAt.toISOString(),
    history: issue.history.map((entry) => ({
      actorId: entry.actorId.toHexString(),
      status: entry.status,
      note: entry.note,
      at: entry.at.toISOString(),
    })),
  };
}

export async function listIssues(db: Db, filters: IssueFilters) {
  const query: Document = {};
  if (filters.bookingId) query.bookingId = filters.bookingId;
  if (filters.status) query.status = filters.status;
  const issues = collection(db, "bookingIssues");
  const [data, total] = await Promise.all([
    issues
      .find(query)
      .sort({ createdAt: -1, _id: -1 })
      .skip((filters.page - 1) * filters.pageSize)
      .limit(filters.pageSize)
      .toArray(),
    issues.countDocuments(query),
  ]);
  return {
    data: data.map(issueView),
    meta: {
      page: filters.page,
      pageSize: filters.pageSize,
      total,
      totalPages: Math.ceil(total / filters.pageSize),
    },
  };
}

export function updateIssue(
  db: Db,
  context: AdminContext,
  id: ObjectId,
  input: UpdateIssue,
  version: number,
) {
  return atomic(db, async (session) => {
    const issues = collection(db, "bookingIssues");
    const current = await issues.findOne({ _id: id }, { session });
    if (!current) throw new ApiError(404, "NOT_FOUND", "Booking issue not found.");
    if (current.version !== version) {
      throw new ApiError(412, "STALE_VERSION", "This issue changed. Reload and try again.");
    }
    const status = input.status ?? current.status;
    const resolution = input.resolution === undefined ? current.resolution : input.resolution;
    if (status === "Resolved" && !resolution?.trim()) {
      throw new ApiError(422, "RESOLUTION_REQUIRED", "Add a resolution before closing this issue.");
    }
    if (status !== "Resolved" && status !== "Dismissed" && input.resolution) {
      throw new ApiError(
        422,
        "INVALID_RESOLUTION",
        "A resolution is only allowed when closing an issue.",
      );
    }
    const note = input.notes ?? input.resolution ?? "";
    const now = new Date();
    const updated = await issues.findOneAndUpdate(
      { _id: id, version },
      {
        $set: {
          status,
          notes: input.notes ?? current.notes,
          resolution,
          updatedAt: now,
        },
        $push: { history: { actorId: context.actorId, status, note, at: now } },
        $inc: { version: 1 },
      },
      { session, returnDocument: "after" },
    );
    if (!updated)
      throw new ApiError(412, "STALE_VERSION", "This issue changed. Reload and try again.");
    await audit(
      db,
      session,
      context,
      "bookingIssue",
      id,
      "Booking issue " + status.toLowerCase(),
      note || "Issue updated",
    );
    return issueView(updated);
  });
}

export function packageModeration(
  db: Db,
  context: AdminContext,
  id: ObjectId,
  input: Moderation,
  version: number,
) {
  return atomic(db, async (session) => {
    const packages = collection(db, "packages");
    const current = await packages.findOne({ _id: id }, { session });
    if (!current) throw new ApiError(404, "NOT_FOUND", "Package not found.");
    if (current.version !== version) {
      throw new ApiError(412, "STALE_VERSION", "This package changed. Reload and try again.");
    }
    if (current.archivedAt)
      throw new ApiError(409, "PACKAGE_ARCHIVED", "An archived package cannot be changed.");
    const nextModeration = input.moderation ?? current.moderation;
    if (nextModeration === "Blocked" && input.visibility === "Public") {
      throw new ApiError(422, "INVALID_MODERATION", "Blocked packages cannot be publicly visible.");
    }
    const visibility = input.moderation === "Blocked" ? "Hidden" : input.visibility;
    if (visibility === "Public" && nextModeration !== "Blocked") {
      const manager = await collection(db, "profiles").findOne(
        { _id: current.managerId, role: "Manager", active: true },
        { session },
      );
      const business = await collection(db, "businesses").findOne(
        { _id: current.businessId, managerId: current.managerId, authorized: true },
        { session },
      );
      const category = await collection(db, "categories").findOne(
        { _id: current.categoryId, active: true },
        { session },
      );
      if (!manager || !business || !category) {
        throw new ApiError(
          409,
          "PACKAGE_NOT_PUBLISHABLE",
          "The manager, business, or category is not eligible for public listings.",
        );
      }
    }
    const { correction } = input;
    if (
      correction &&
      (current.menu.length !== correction.menu.length ||
        current.menu.some((row, index) => !row.itemId.equals(correction.menu[index]?.itemId)))
    ) {
      throw new ApiError(422, "INVALID_MENU", "Keep the original menu items and their order.");
    }
    const changes: Document = {
      ...(input.featured !== undefined && { featured: input.featured }),
      ...(correction && {
        ...correction,
        normalizedName: normalizeName(correction.name),
        menu: current.menu.map((row, index) => ({ ...row, ...correction.menu[index] })),
      }),
      updatedAt: new Date(),
      ...(visibility !== undefined && { visibility }),
      ...(input.moderation !== undefined && { moderation: input.moderation }),
      ...(input.archived && { archivedAt: new Date(), available: false, visibility: "Hidden" }),
    };
    const updated = await packages.findOneAndUpdate(
      { _id: id, version },
      { $set: changes, $inc: { version: 1 } },
      { session, returnDocument: "after" },
    );
    if (!updated)
      throw new ApiError(412, "STALE_VERSION", "This package changed. Reload and try again.");
    const action = input.archived
      ? "Package archived"
      : correction
        ? "Package content corrected"
        : input.featured !== undefined
          ? input.featured
            ? "Package featured"
            : "Feature removed"
          : input.moderation
            ? "Package moderation changed to " + input.moderation
            : "Package visibility changed to " + (visibility ?? current.visibility);
    await audit(db, session, context, "package", id, action, input.reason);
    return {
      id: updated._id.toHexString(),
      version: updated.version,
      visibility: updated.visibility,
      moderation: updated.moderation,
      archived: updated.archivedAt !== null,
      available: updated.available,
    };
  });
}
