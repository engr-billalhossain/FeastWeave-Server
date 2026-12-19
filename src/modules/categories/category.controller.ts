import { Router, type RequestHandler, type Response } from "express";
import type { Db } from "mongodb";
import type { ZodType } from "zod";
import { activePrincipal } from "../../middleware/access.js";
import { ApiError } from "../../middleware/error-handler.js";
import { expectedVersion } from "../catalogue/validation.js";
import * as service from "./category.service.js";
import { categoryId, categoryKey, createCategory, patchCategory } from "./category.validation.js";

function context(res: Response) {
  return {
    actorId: activePrincipal(res).profile._id,
    requestId: String(res.getHeader("X-Request-Id")),
  };
}

function parse<T>(schema: ZodType<T>, body: unknown) {
  const result = schema.safeParse(body);
  if (!result.success) {
    const field = result.error.issues[0]?.path[0];
    throw new ApiError(
      422,
      "INVALID_CATEGORY",
      field
        ? "Invalid category field " + String(field) + "."
        : "Check the category fields and remove unsupported values.",
    );
  }
  return result.data;
}

function sendCategory(
  res: Response,
  data: Awaited<ReturnType<typeof service.getAdmin>>,
  status = 200,
) {
  res
    .status(status)
    .set("ETag", '"' + data.version + '"')
    .json({ data });
}

export function categoryController(db: Db) {
  const publicRoutes = Router();
  const admin = Router();
  const noFilters: RequestHandler = (req, _res, next) => {
    if (Object.keys(req.query).length) {
      throw new ApiError(422, "INVALID_FILTERS", "Category routes accept no query parameters.");
    }
    next();
  };

  publicRoutes.use(noFilters);
  publicRoutes.get("/", async (_req, res) => {
    res.json({ data: await service.listPublic(db) });
  });
  publicRoutes.get("/:key", async (req, res) => {
    res.json({ data: await service.getPublic(db, categoryKey(req.params.key)) });
  });

  admin.use(noFilters);
  admin.get("/", async (_req, res) => {
    res.json({ data: await service.listAdmin(db) });
  });
  admin.get("/:id", async (req, res) => {
    sendCategory(res, await service.getAdmin(db, categoryId(req.params.id)));
  });
  admin.post("/", async (req, res) => {
    const data = await service.create(db, context(res), parse(createCategory, req.body));
    res.location("/api/v1/admin/categories/" + data.id);
    sendCategory(res, data, 201);
  });
  admin.patch("/:id", async (req, res) => {
    const data = await service.update(
      db,
      context(res),
      categoryId(req.params.id),
      expectedVersion(req.get("If-Match")),
      parse(patchCategory, req.body),
    );
    sendCategory(res, data);
  });
  admin.delete("/:id", async (req, res) => {
    if (
      req.body !== undefined &&
      (!req.body || Array.isArray(req.body) || Object.keys(req.body).length)
    ) {
      throw new ApiError(400, "INVALID_BODY", "This operation accepts no fields.");
    }
    await service.remove(
      db,
      context(res),
      categoryId(req.params.id),
      expectedVersion(req.get("If-Match")),
    );
    res.status(204).end();
  });
  return { publicRoutes, admin };
}
