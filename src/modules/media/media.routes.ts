import { raw, Router } from "express";
import type { Db } from "mongodb";
import { z } from "zod";
import type { Env } from "../../config/env.js";
import { collection, type Profile } from "../../db/models.js";
import { activePrincipal, authenticate, requireActiveAccount } from "../../middleware/access.js";
import { ApiError } from "../../middleware/error-handler.js";
import { requestLimit } from "../../middleware/request-limit.js";
import type { Auth } from "../auth/auth.js";
import { maximumBytes, uploadToImgBB } from "./imgbb.js";

const purposes = z.enum(["avatar", "package", "item", "category", "business"]);
const allowedRoles: Record<z.infer<typeof purposes>, Profile["role"][]> = {
  avatar: ["Customer", "Manager"],
  package: ["Manager"],
  item: ["Manager"],
  category: ["Admin"],
  business: ["Manager"],
};

async function readUpload(body: Buffer, contentType: string) {
  const invalid = new ApiError(400, "INVALID_UPLOAD", "Send one image file and its purpose.");
  let fields: FormData;
  try {
    fields = await new Response(body, { headers: { "Content-Type": contentType } }).formData();
  } catch {
    throw invalid;
  }
  const file = fields.get("file");
  const purpose = purposes.safeParse(fields.get("purpose"));
  if ([...fields.keys()].length !== 2 || !(file instanceof File) || !purpose.success) throw invalid;
  return { file, purpose: purpose.data };
}

export function mediaRouter(env: Env, auth: Auth | null, db?: Db) {
  const router = Router();
  const allowUpload = requestLimit(24, 60_000);
  router.post(
    "/media",
    authenticate(env, auth, db),
    requireActiveAccount,
    (req, res, next) => {
      if (!env.IMGBB_API_KEY)
        throw new ApiError(503, "MEDIA_UNAVAILABLE", "Image uploads are unavailable.");
      if (!req.is("multipart/form-data"))
        throw new ApiError(415, "INVALID_UPLOAD", "Send multipart form data.");
      if (!allowUpload(String(activePrincipal(res).profile._id))) {
        throw new ApiError(429, "RATE_LIMITED", "Wait a minute before uploading more photos.");
      }
      next();
    },
    // Bound the incoming stream, including multipart headers, before parsing it.
    raw({ type: "multipart/form-data", limit: maximumBytes + 16_384, inflate: false }),
    async (req, res) => {
      const { profile } = activePrincipal(res);
      const { file, purpose } = await readUpload(req.body, req.get("Content-Type")!);
      if (!allowedRoles[purpose].includes(profile.role)) {
        throw new ApiError(403, "FORBIDDEN", "You cannot upload this type of photo.");
      }
      const { id, url, width, height } = await uploadToImgBB(
        env.IMGBB_API_KEY!,
        file,
        purpose === "avatar",
      );
      const ownerId = profile._id;
      // Keep the existing unique media index and namespace provider IDs by use and owner.
      const publicId = `imgbb/${purpose}/${ownerId}/${id}`;
      const media = await collection(db!, "media").findOneAndUpdate(
        { publicId, version: 1, ownerId },
        { $setOnInsert: { url, createdAt: new Date() } },
        { upsert: true, returnDocument: "after" },
      );
      res.status(201).json({ data: { id: media!._id, url: media!.url, width, height } });
    },
  );
  return router;
}
