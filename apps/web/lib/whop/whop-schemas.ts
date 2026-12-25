import { z } from 'zod';
export const personaIdSchema = z.string().uuid();

const VariantSchema = z
  .object({
    title: z.string().min(1).max(80).optional(),
    currency: z.string().regex(/^[a-z]{3}$/),
    initialPrice: z.string().regex(/^\d+(?:\.\d{1,2})?$/),
    renewalPrice: z.string().regex(/^\d+(?:\.\d{1,2})?$/).optional(),
    billingPeriodDays: z.number().int().min(1).max(1095).optional(),
    trialPeriodDays: z.number().int().min(0).max(365).optional(),
  })
  .strict();

export const CreateProductBodySchema = z
  .object({
    personaId: personaIdSchema,
    title: z.string().min(1).max(80),
    description: z.string().max(1500).optional(),
    variants: z.array(VariantSchema).min(1).max(10),
  })
  .strict();
