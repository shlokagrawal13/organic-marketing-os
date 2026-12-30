import { z } from "zod";

const price = z.object({
  estimatedCostUsd: z.number().finite().positive().max(100),
  credits: z.number().int().nonnegative().max(10000),
});
const model = price.extend({ model: z.string().trim().min(1).max(160) });
const options = z.array(z.string().trim().min(1).max(64)).min(1).max(64);
const mediaStatus = z.object({
  workerOnline: z.boolean(),
  storageConfigured: z.boolean(),
  billingMode: z.enum(["credits", "self_hosted"]),
  models: z
    .array(
      z.discriminatedUnion("kind", [
        model.extend({
          kind: z.literal("image"),
          options: z.object({
            sizes: options,
            qualities: options,
            backgrounds: options,
          }),
          imageEdit: price.extend({ maxSourceImages: z.literal(4) }).nullish(),
        }),
        model.extend({
          kind: z.literal("voice"),
          options: z.object({
            voices: options,
            responseFormats: options,
            speed: z.object({
              min: z.number().min(0.25).max(1),
              max: z.number().min(1).max(4),
              step: z.number().positive().max(4),
            }),
          }),
          imageEdit: z.null().optional(),
        }),
        model.extend({
          kind: z.literal("video"),
          options: z.null().optional(),
          imageEdit: z.null().optional(),
        }),
      ]),
    )
    .max(3),
});

export function parseMediaStatus(raw: unknown) {
  const parsed = mediaStatus.safeParse(raw);
  if (!parsed.success) return null;
  const { billingMode, models } = parsed.data;
  if (new Set(models.map((m) => m.kind)).size !== models.length) return null;
  const validCredits = (credits: number) =>
    billingMode === "credits" ? credits > 0 : credits === 0;
  for (const entry of models) {
    if (
      !validCredits(entry.credits) ||
      (entry.imageEdit && !validCredits(entry.imageEdit.credits))
    )
      return null;
  }
  return parsed.data;
}
