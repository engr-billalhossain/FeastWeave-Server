
import { createHash } from "node:crypto";
import { ObjectId, type ClientSession, type Db } from "mongodb";
import { buildBooking } from "./bookings.js";
import { cateringMenus } from "./catering-menus.js";
import { atomic } from "./connection.js";
import type {
  Booking,
  Business,
  CateringPackage,
  Category,
  Collections,
  Profile,
  Stage,
  Transaction,
} from "./models.js";
import { categorySlug, normalizeName } from "./names.js";
import { buildAttempt } from "./payments.js";

export function assertSeedTarget(environment: string, name: string) {
  if (!["development", "test"].includes(environment) || !/_(dev|development|test)$/.test(name)) {
    throw new Error(
      "Seed requires development or test and a database ending in _dev, _development or _test.",
    );
  }
}

const hash = (key: string) =>
  createHash("sha256")
    .update("feastweave:t25:" + key)
    .digest("hex");
const id = (key: string) => new ObjectId(hash(key).slice(0, 24));
const start = new Date("2025-12-01T00:00:00Z");
const base = (key: string) => ({ _id: id(key), createdAt: start, updatedAt: start, version: 1 });

function business(manager: string, name: string): Business {
  return {
    ...base("business:" + manager),
    managerId: id(manager),
    name,
    description: "Sample catering business in Dhaka",
    address: "Example Avenue, Dhaka",
    phone: "+8801000000000",
    authorized: true,
    authorizedBy: id("A1"),
    imageId: null,
  };
}

function category(name: string, icon: string, description: string): Category {
  return {
    ...base(name),
    name,
    normalizedName: normalizeName(name),
    slug: categorySlug(name),
    description,
    icon,
    imageId: null,
    active: true,
  };
}

const banquet = category("Banquet", "utensils", "Banquet menus");
const lunch = category("Lunch", "soup", "Lunch menus");
const categories = [
  banquet,
  lunch,
  category("Breakfast", "coffee", "Start the day with paratha, eggs and milk tea."),
  category("Dinner", "chef-hat", "Evening menus with grilled mains, rice and sides."),
  category("Wedding", "heart", "Kacchi biryani, chicken roast and borhani for the big day."),
  category("Birthday Buffet", "cake", "Party favourites, finger foods and birthday cake."),
  category("Corporate Dining", "briefcase-business", "Boxed meals and buffets for office events."),
  category("Family Feast", "users", "Generous sharing platters for family gatherings."),
  category("Outdoor Grill", "trees", "Charcoal kebabs and grilled chicken for picnics."),
  category("Mezban", "cooking-pot", "Chattogram-style beef curry, dal and steamed rice."),
  category("Party Snacks", "party-popper", "Samosas, mini rolls and bites to pass around."),
  category("Vegetarian", "leaf", "Meat-free menus with paneer, lentils and seasonal vegetables."),
];

function insertMissing<K extends keyof Collections>(
  db: Db,
  session: ClientSession,
  name: K,
  rows: Collections[K][],
) {
  return db.collection(name).bulkWrite(
    rows.map((row) => ({
      updateOne: {
        filter: { _id: row._id },
        update: { $setOnInsert: row },
        upsert: true,
      },
    })),
    { session },
  );
}

export function seedCategories(db: Db, environment: string, session: ClientSession) {
  assertSeedTarget(environment, db.databaseName);
  return insertMissing(db, session, "categories", categories);
}

function menuPhoto(photo: number | string) {
  const url =
    typeof photo === "number"
      ? `https://images.pexels.com/photos/${photo}/pexels-photo-${photo}.jpeg?auto=compress&cs=tinysrgb`
      : `https://images.unsplash.com/photo-${photo}?auto=format`;
  return url + "&fit=crop&w=960&h=640&q=83";
}

// Independent of the booking fixtures. These sample managers have no sign-in credentials.
export async function seedCateringMenus(db: Db, environment: string) {
  assertSeedTarget(environment, db.databaseName);
  const kitchens = [
    business("Menu1", "Shapla Catering"),
    business("Menu2", "Meghna Kitchen"),
    business("Menu3", "Bhorer Table"),
    business("Menu4", "Courtyard Grill"),
  ];
  const managers: Profile[] = kitchens.map(({ managerId }) => ({
    _id: managerId,
    userId: "dev:menu:" + managerId,
    role: "Manager",
    active: true,
    authorizationVersion: 1,
    version: 1,
    createdAt: start,
    updatedAt: start,
  }));
  const media: Collections["media"][] = [];
  const packages: CateringPackage[] = [];
  const now = Date.now();
  for (const [groupIndex, group] of cateringMenus.entries()) {
    const category = categories.find((entry) => entry.name === group.category);
    if (!category) throw new Error("Unknown menu category " + group.category);
    for (const [index, meal] of group.items.entries()) {
      const kitchen = kitchens[(groupIndex + index) % kitchens.length]!;
      const key = "catering:" + category.slug + ":" + meal.name;
      const cover = id("cover:" + key);
      // Give each category one place on the first page when sorted by recent updates.
      const createdAt = new Date(now - index);
      media.push({
        _id: cover,
        ownerId: kitchen.managerId,
        publicId: "demo/menus/" + cover,
        version: 1,
        url: menuPhoto(meal.photo),
        createdAt,
      });
      packages.push({
        _id: id(key),
        version: 1,
        createdAt,
        updatedAt: createdAt,
        categoryId: category._id,
        businessId: kitchen._id,
        managerId: kitchen.managerId,
        name: meal.name,
        normalizedName: normalizeName(meal.name),
        description: meal.description,
        imageIds: [cover],
        unitPriceMinor: BigInt(meal.priceBdt) * 100n,
        currency: "BDT",
        minGuests: meal.minGuests,
        menu: meal.dishes.map(([foodCategory, name, description], i) => ({
          itemId: id(key + ":" + name),
          foodCategory,
          name,
          description,
          imageId: i === 0 ? cover : null,
        })),
        additionalInfo: group.service,
        available: true,
        visibility: "Public",
        moderation: "Allowed",
        featured: false,
        archivedAt: null,
        lastBookingId: null,
      });
    }
  }
  return atomic(db, async (session) => {
    await seedCategories(db, environment, session);
    await insertMissing(db, session, "profiles", managers);
    await insertMissing(db, session, "businesses", kitchens);
    await insertMissing(db, session, "media", media);
    const result = await insertMissing(db, session, "packages", packages);
    return result.upsertedCount;
  });
}

function offer(
  key: string,
  owner: Business,
  group: Category,
  name: string,
  unitPriceMinor: bigint,
  main: string,
  side: string,
): CateringPackage {
  return {
    ...base(key),
    businessId: owner._id,
    managerId: owner.managerId,
    categoryId: group._id,
    name,
    normalizedName: normalizeName(name),
    description: main + " served with " + side,
    imageIds: [id("cover:" + key)],
    unitPriceMinor,
    currency: "BDT",
    minGuests: 10,
    menu: [
      {
        itemId: id(key + ":main"),
        name: main,
        description: "One serving per guest",
        foodCategory: "Main",
        imageId: null,
      },
      {
        itemId: id(key + ":side"),
        name: side,
        description: "Served on the side",
        foodCategory: "Side",
        imageId: null,
      },
    ],
    additionalInfo: "Serving utensils included.",
    available: true,
    visibility: "Public",
    moderation: "Allowed",
    featured: key === "P1",
    archivedAt: null,
    lastBookingId: null,
  };
}

type SampleOffer = {
  key: string;
  manager: "M1" | "M2";
  category: "Banquet" | "Lunch";
  name: string;
  unitPriceMinor: bigint;
  main: string;
  side: string;
  photo: string;
};

const sampleOffers: readonly SampleOffer[] = [
  {
    key: "P1",
    manager: "M1",
    category: "Banquet",
    name: "Wedding feast",
    unitPriceMinor: 50000n,
    main: "Kacchi biryani",
    side: "Cucumber salad",
    photo: "1589302168068-964664d93dc0",
  },
  {
    key: "P2",
    manager: "M1",
    category: "Lunch",
    name: "Office lunch",
    unitPriceMinor: 25000n,
    main: "Chicken pulao",
    side: "Raita",
    photo: "1528735602780-2552fd46c7af",
  },
  {
    key: "P3",
    manager: "M2",
    category: "Lunch",
    name: "Garden lunch",
    unitPriceMinor: 20000n,
    main: "Vegetable khichuri",
    side: "Tomato chutney",
    photo: "1512621776951-a57141f2eefd",
  },
  {
    key: "P4",
    manager: "M1",
    category: "Banquet",
    name: "Royal Kacchi Wedding Set",
    unitPriceMinor: 88000n,
    main: "Kacchi biryani",
    side: "Chilled borhani",
    photo: "1631515243349-e0cb75fb8d3a",
  },
  {
    key: "P5",
    manager: "M2",
    category: "Banquet",
    name: "Shahi Roast & Polao",
    unitPriceMinor: 76000n,
    main: "Mutton roast",
    side: "Chinigura polao",
    photo: "1565557623262-b51c2513a641",
  },
  {
    key: "P6",
    manager: "M1",
    category: "Banquet",
    name: "Dhaka Dawat Buffet",
    unitPriceMinor: 82000n,
    main: "Beef rezala",
    side: "Basanti polao",
    photo: "1555939594-58d7cb561ad1",
  },
  {
    key: "P7",
    manager: "M2",
    category: "Banquet",
    name: "Bengali Fish Feast",
    unitPriceMinor: 64000n,
    main: "Rui fish kalia",
    side: "Steamed rice",
    photo: "1596797038530-2c107229654b",
  },
  {
    key: "P8",
    manager: "M1",
    category: "Banquet",
    name: "Charcoal Grilled Chicken Banquet",
    unitPriceMinor: 69000n,
    main: "Charcoal grilled chicken",
    side: "Zafrani pulao",
    photo: "1626777552726-4a6b54c97e46",
  },
  {
    key: "P9",
    manager: "M2",
    category: "Banquet",
    name: "Royal Tehari Reception",
    unitPriceMinor: 59000n,
    main: "Beef tehari",
    side: "Fresh cucumber salad",
    photo: "1633945274405-b6c8069047b0",
  },
  {
    key: "P10",
    manager: "M1",
    category: "Banquet",
    name: "Kacchi & Borhani Banquet",
    unitPriceMinor: 85000n,
    main: "Aromatic kacchi biryani",
    side: "Mint borhani",
    photo: "1504674900247-0877df9cc836",
  },
  {
    key: "P11",
    manager: "M2",
    category: "Banquet",
    name: "Nawabi Mutton Rezala Table",
    unitPriceMinor: 91000n,
    main: "Mutton rezala",
    side: "Saffron polao",
    photo: "1603894584373-5ac82b2ae398",
  },
  {
    key: "P12",
    manager: "M1",
    category: "Banquet",
    name: "Traditional Wedding Roast Menu",
    unitPriceMinor: 73000n,
    main: "Chicken roast",
    side: "Fragrant pulao",
    photo: "1512058564366-18510be2db19",
  },
  {
    key: "P13",
    manager: "M2",
    category: "Banquet",
    name: "Seafood Celebration Feast",
    unitPriceMinor: 98000n,
    main: "Prawn malai curry",
    side: "Lemon rice",
    photo: "1547592180-85f173990554",
  },
  {
    key: "P14",
    manager: "M1",
    category: "Banquet",
    name: "Garden Wedding Buffet",
    unitPriceMinor: 67000n,
    main: "Grilled paneer",
    side: "Seasonal vegetables",
    photo: "1604382354936-07c5d9983bd3",
  },
  {
    key: "P15",
    manager: "M2",
    category: "Banquet",
    name: "Signature Dhaka Reception",
    unitPriceMinor: 78000n,
    main: "Beef bhuna",
    side: "Plain polao",
    photo: "1559847844-5315695dadae",
  },
  {
    key: "P16",
    manager: "M1",
    category: "Banquet",
    name: "Family Kacchi Platter",
    unitPriceMinor: 55000n,
    main: "Kacchi biryani",
    side: "Seasonal salad",
    photo: "1476224203421-9ac39bcb3327",
  },
  {
    key: "P17",
    manager: "M2",
    category: "Banquet",
    name: "Premium Banquet Spread",
    unitPriceMinor: 99000n,
    main: "Tandoori chicken",
    side: "Naan and green salad",
    photo: "1565299624946-b28f40a0ae38",
  },
  {
    key: "P18",
    manager: "M1",
    category: "Lunch",
    name: "Corporate Executive Lunch",
    unitPriceMinor: 42000n,
    main: "Grilled chicken",
    side: "Herbed rice and salad",
    photo: "1546069901-ba9599a7e63c",
  },
  {
    key: "P19",
    manager: "M2",
    category: "Lunch",
    name: "Bengali Lunchbox Platter",
    unitPriceMinor: 28500n,
    main: "Chicken curry",
    side: "Steamed rice and lentils",
    photo: "1540189549336-e6e99c3679fe",
  },
  {
    key: "P20",
    manager: "M1",
    category: "Lunch",
    name: "Chicken Roast & Rice",
    unitPriceMinor: 35000n,
    main: "Bengali chicken roast",
    side: "Pulao and salad",
    photo: "1490645935967-10de6ba17061",
  },
  {
    key: "P21",
    manager: "M2",
    category: "Lunch",
    name: "Seasonal Vegetable Lunch",
    unitPriceMinor: 22000n,
    main: "Vegetable curry",
    side: "Steamed rice and dal",
    photo: "1525351484163-7529414344d8",
  },
  {
    key: "P22",
    manager: "M1",
    category: "Lunch",
    name: "Fish Curry Lunch",
    unitPriceMinor: 33000n,
    main: "Rui fish curry",
    side: "Rice and sautéed greens",
    photo: "1565299507177-b0ac66763828",
  },
  {
    key: "P23",
    manager: "M2",
    category: "Lunch",
    name: "Beef Bhuna Lunch",
    unitPriceMinor: 38000n,
    main: "Slow-cooked beef bhuna",
    side: "Chinigura rice and salad",
    photo: "1568901346375-23c9450c58cd",
  },
  {
    key: "P24",
    manager: "M1",
    category: "Lunch",
    name: "Pulao & Grilled Chicken Lunch",
    unitPriceMinor: 39000n,
    main: "Grilled chicken",
    side: "Vegetable pulao",
    photo: "1571091718767-18b5b1457add",
  },
  {
    key: "P25",
    manager: "M2",
    category: "Lunch",
    name: "Corporate Buffet Lunch",
    unitPriceMinor: 45000n,
    main: "Chicken biryani",
    side: "Raita and seasonal salad",
    photo: "1529042410759-befb1204b468",
  },
  {
    key: "P26",
    manager: "M1",
    category: "Lunch",
    name: "Khichuri Rainy Day Lunch",
    unitPriceMinor: 23000n,
    main: "Beef bhuna khichuri",
    side: "Crispy beguni",
    photo: "1565958011703-44f9829ba187",
  },
  {
    key: "P27",
    manager: "M2",
    category: "Lunch",
    name: "Paneer & Vegetable Lunch",
    unitPriceMinor: 26000n,
    main: "Paneer curry",
    side: "Jeera rice and salad",
    photo: "1563805042-7684c019e1cb",
  },
  {
    key: "P28",
    manager: "M1",
    category: "Lunch",
    name: "Stir-Fried Noodles Lunch",
    unitPriceMinor: 24000n,
    main: "Vegetable noodles",
    side: "Crispy chicken bites",
    photo: "1551024506-0bccd828d307",
  },
  {
    key: "P29",
    manager: "M2",
    category: "Lunch",
    name: "Light Lunch & Fresh Salad",
    unitPriceMinor: 21000n,
    main: "Roasted chicken salad",
    side: "Warm dinner rolls",
    photo: "1563729784474-d77dbb933a9e",
  },
  {
    key: "P30",
    manager: "M1",
    category: "Lunch",
    name: "Chicken Biryani Bowl",
    unitPriceMinor: 31000n,
    main: "Chicken biryani",
    side: "Cucumber raita",
    photo: "1484723091739-30a097e8f929",
  },
];

function demoOffer(key: string, m1: Business, m2: Business) {
  const sample = sampleOffers.find((item) => item.key === key);
  if (!sample) throw new Error("Missing sample package " + key + ".");
  return offer(
    sample.key,
    sample.manager === "M1" ? m1 : m2,
    sample.category === "Banquet" ? banquet : lunch,
    sample.name,
    sample.unitPriceMinor,
    sample.main,
    sample.side,
  );
}

function stockPhoto(photo: string) {
  return "https://images.unsplash.com/photo-" + photo + "?auto=format&fit=crop&w=800&q=85";
}

function progress(booking: Booking, target: Stage, event: number) {
  const path: Stage[] =
    target === "Rejected" ? ["Rejected"] : ["Confirmed", "Preparation", "In Progress", "Completed"];
  for (const to of path) {
    if (booking.bookingStatus === target) break;
    const at = new Date(event + booking.version * 60_000);
    booking.history.push({ actorId: booking.managerId, from: booking.bookingStatus, to, at });
    booking.bookingStatus = to;
    booking.version++;
    booking.updatedAt = at;
    if (to === "Completed") booking.completedAt = at;
  }
}

function payment(booking: Booking, status: "Paid" | "Failed" | "Refunded"): Transaction {
  const key = booking.reference + "-" + status;
  const createdAt = new Date(booking.updatedAt.getTime() + 60_000);
  const verifiedAt = new Date(createdAt.getTime() + 60_000);
  const refundedAt = status === "Refunded" ? new Date(verifiedAt.getTime() + 60_000) : null;
  const updatedAt = refundedAt ?? verifiedAt;
  const attempt = buildAttempt(id(key), booking, key, "sandbox", createdAt);
  const everSettled = status !== "Failed";
  if (everSettled) {
    booking.paidAt = verifiedAt;
    booking.settledAttemptId = attempt._id;
  }
  booking.refundedAt = refundedAt;
  booking.updatedAt = updatedAt;
  booking.version += refundedAt ? 3 : 2;
  booking.paymentStatus = status;
  return {
    ...attempt,
    status,
    phase: "closed",
    everSettled,
    open: false,
    nextCheckAt: null,
    providerReference: everSettled ? "demo-" + key : null,
    method: everSettled ? "sandbox" : null,
    reason: everSettled ? null : "failed",
    verifiedAt,
    refundedAt,
    updatedAt,
    version: refundedAt ? 3 : 2,
  };
}

// Fixed IDs and dates reproduce the reporting dataset in docs/delivery/test-plan.md (T25).
export async function seedDevelopment(db: Db, environment: string) {
  assertSeedTarget(environment, db.databaseName);
  return atomic(db, async (session) => {
    async function put<K extends keyof Collections>(name: K, doc: Collections[K]) {
      await db
        .collection(name)
        .updateOne({ _id: doc._id }, { $setOnInsert: doc }, { upsert: true, session });
    }

    const roles: Record<string, Profile["role"]> = {
      A1: "Admin",
      M1: "Manager",
      M2: "Manager",
      C1: "Customer",
      C2: "Customer",
    };
    for (const [key, role] of Object.entries(roles)) {
      // No credentials or adapter records. These IDs represent test principals only.
      await put("profiles", {
        ...base(key),
        userId: "dev:" + key,
        role,
        active: true,
        authorizationVersion: 1,
      });
    }

    const m1 = business("M1", "Dhaka Table");
    const m2 = business("M2", "Garden Kitchen");
    const p1 = demoOffer("P1", m1, m2);
    const p2 = demoOffer("P2", m1, m2);
    const p3 = demoOffer("P3", m1, m2);
    for (const owner of [m1, m2]) await put("businesses", owner);
    await seedCategories(db, environment, session);
    for (const pkg of [p1, p2, p3]) {
      const publicId = "demo/" + pkg._id.toHexString();
      await put("media", {
        _id: pkg.imageIds[0]!,
        ownerId: pkg.managerId,
        publicId,
        version: 1,
        url: "https://example.invalid/" + publicId + ".jpg",
        createdAt: start,
      });
      await put("packages", pkg);
    }

    const rows = [
      ["B1", "C1", p1, 100, "2026-01-10", "Completed", ["Failed", "Paid"]],
      ["B2", "C2", p1, 20, "2026-01-12", "Completed", []],
      ["B3", "C1", p1, 30, "2026-01-15", "Confirmed", []],
      ["B4", "C2", p2, 20, "2026-01-20", "Rejected", []],
      ["B5", "C1", p3, 40, "2026-02-10", "Completed", ["Refunded"]],
      ["B6", "C2", p3, 60, "2026-02-15", "Completed", ["Failed"]],
      ["B7", "C1", p3, 45, "2026-02-20", "Pending", []],
    ] as const;
    for (const [ref, customer, pkg, guestCount, eventDate, stage, outcomes] of rows) {
      const event = Date.parse(eventDate + "T12:00:00+06:00");
      const booking = buildBooking(
        id(ref),
        { profileId: id(customer), name: "Demo " + customer },
        pkg,
        pkg === p3 ? m2 : m1,
        pkg === p1 ? banquet : lunch,
        {
          eventType: "Reception",
          eventDate,
          guestCount,
          venue: "Sample Hall, Dhaka",
          contact: "+8801000000000",
          specialRequirements: "",
        },
        "demo-" + ref,
        hash(ref),
        new Date(event - 7 * 86400000),
      );
      progress(booking, stage, event);
      for (const status of outcomes) await put("transactions", payment(booking, status));
      await put("bookings", booking);
      await put("notifications", {
        _id: id("notice:" + ref),
        recipientId: booking.customerId,
        eventKey: "demo:" + ref,
        type: "booking",
        bookingId: booking._id,
        summary: "Booking " + ref + " received",
        createdAt: booking.createdAt,
        readAt: null,
      });
      await put("auditLogs", {
        _id: id("log:" + ref),
        actorId: null,
        action: "Seed booking",
        resourceType: "booking",
        resourceId: booking._id,
        requestId: "seed:" + ref,
        outcome: "success",
        reason: null,
        createdAt: booking.createdAt,
      });
      if (booking.paymentStatus === "Paid") {
        await put("reviews", {
          _id: id("review:" + ref),
          bookingId: booking._id,
          customerId: booking.customerId,
          packageId: pkg._id,
          rating: 5,
          feedback: "The menu arrived on time.",
          publishConsent: false,
          published: false,
          createdAt: new Date(booking.updatedAt.getTime() + 60000),
        });
      }
    }
  });
}

export async function seedSampleCatalogue(db: Db, environment: string) {
  assertSeedTarget(environment, db.databaseName);
  return atomic(db, async (session) => {
    async function put<K extends keyof Collections>(name: K, doc: Collections[K]) {
      await db
        .collection(name)
        .updateOne({ _id: doc._id }, { $setOnInsert: doc }, { upsert: true, session });
    }

    const m1 = business("M1", "Dhaka Table");
    const m2 = business("M2", "Garden Kitchen");
    for (const owner of [m1, m2]) await put("businesses", owner);
    await seedCategories(db, environment, session);

    for (const sample of sampleOffers) {
      const pkg = demoOffer(sample.key, m1, m2);
      await put("packages", pkg);
      await db.collection("media").updateOne(
        { _id: pkg.imageIds[0]! },
        {
          $set: { url: stockPhoto(sample.photo) },
          $setOnInsert: {
            ownerId: pkg.managerId,
            publicId: "demo/" + pkg._id.toHexString(),
            version: 1,
            createdAt: start,
          },
        },
        { upsert: true, session },
      );
    }
  });
}
