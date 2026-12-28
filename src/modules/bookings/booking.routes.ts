import { Router, type Response } from "express";
import type { Db } from "mongodb";

import type { Env } from "../../config/env.js";
import {
  activePrincipal,
  authenticate,
  requireActiveAccount,
  requireRole,
} from "../../middleware/access.js";
import { ApiError } from "../../middleware/error-handler.js";
import type { Auth } from "../auth/auth.js";
import * as service from "./booking.service.js";
import { bookingCheckoutRouter } from "../payments/payment.routes.js";
import {
  bookingFilters,
  bookingId,
  createBooking,
  decision,
  emptyBody,
  expectedVersion,
  idempotencyKey,
  parse,
  progress,
  review,
} from "./booking.validation.js";

function context(res: Response) {
  return {
    actorId: activePrincipal(res).profile._id,
    requestId: String(res.getHeader("X-Request-Id")),
  };
}

export function bookingRouter(env: Env, auth: Auth | null, db?: Db) {
  const router = Router();
  router.use(authenticate(env, auth, db), requireActiveAccount);
  if (!db) return router;

  router.post("/", requireRole("Customer"), async (req, res) => {
    const { profile, user } = activePrincipal(res);
    const key = idempotencyKey(req);
    const body = parse(createBooking, req.body);
    const data = await service.submit(
      db,
      { profileId: profile._id, name: user.name },
      key,
      body,
      context(res),
    );
    res.status(201).json({ data });
  });

  router.get("/", async (req, res) => {
    const filters = bookingFilters.safeParse(req.query);
    if (!filters.success) throw new ApiError(422, "INVALID_FILTERS", "Invalid booking filters.");
    res.json(await service.list(db, activePrincipal(res).profile, filters.data));
  });

  router.get("/:id", async (req, res) => {
    const data = await service.find(
      db,
      activePrincipal(res).profile,
      parse(bookingId, req.params.id),
    );
    res.json({ data });
  });

  router.post("/:id/cancel", requireRole("Customer"), async (req, res) => {
    parse(emptyBody, req.body);
    const data = await service.transition(
      db,
      context(res),
      parse(bookingId, req.params.id),
      expectedVersion(req),
      "Cancelled",
    );
    res.json({ data });
  });

  router.post("/:id/decision", requireRole("Manager"), async (req, res) => {
    const choice = parse(decision, req.body).decision;
    const data = await service.transition(
      db,
      context(res),
      parse(bookingId, req.params.id),
      expectedVersion(req),
      choice === "accept" ? "Awaiting Payment" : "Rejected",
    );
    res.json({ data });
  });

  router.post("/:id/progress", requireRole("Manager"), async (req, res) => {
    const stage = parse(progress, req.body).stage;
    const data = await service.transition(
      db,
      context(res),
      parse(bookingId, req.params.id),
      expectedVersion(req),
      stage,
    );
    res.json({ data });
  });

  router.post("/:id/reviews", requireRole("Customer"), async (req, res) => {
    const data = await service.addBookingReview(
      db,
      activePrincipal(res).profile._id,
      parse(bookingId, req.params.id),
      parse(review, req.body),
    );
    res.status(201).json({ data });
  });

  router.use(bookingCheckoutRouter(env, db));
  return router;
}
