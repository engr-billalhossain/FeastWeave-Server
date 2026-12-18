import { Router } from "express";

export const healthRouter = Router();

healthRouter.get("/", (_req, res) => {
  res.set("Cache-Control", "no-store").json({ data: { status: "ok" } });
});
