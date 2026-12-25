import { z } from 'zod';
import type { PostEngineerClient } from './client.js';
import {
  whopCreateCheckoutLink,
  whopCreateProduct,
  whopProducts,
  whopSales,
  whopStatus,
} from './client-commerce.js';
import { handleLibraryCall, type McpToolResponse } from './tools-call.js';

const PersonaShape = {
  personaId: z.string().uuid().describe('Persona.'),
};

export const CommerceStatusShape = { ...PersonaShape };
export const CommerceProductsShape = { ...PersonaShape };
export const CommerceSalesShape = {
  ...PersonaShape,
  postId: z.string().uuid().optional().describe('Post.'),
  days: z.number().int().min(1).max(90).optional().describe('Days.'),
};

const VariantShape = {
  title: z.string().min(1).max(80).optional().describe('Variant title.'),
  currency: z.string().regex(/^[a-z]{3}$/).describe('Currency.'),
  initialPrice: z.string().regex(/^\d+(?:\.\d{1,2})?$/).describe('Initial price.'),
  renewalPrice: z.string().regex(/^\d+(?:\.\d{1,2})?$/).optional().describe('Renewal price.'),
  billingPeriodDays: z.number().int().min(1).max(1095).optional().describe('Billing days.'),
  trialPeriodDays: z.number().int().min(0).max(365).optional().describe('Trial days.'),
};

export const CommerceCreateProductShape = {
  ...PersonaShape,
  title: z.string().min(1).max(80).describe('Product title.'),
  description: z.string().max(1500).optional().describe('Description.'),
  variants: z.array(z.object(VariantShape).strict()).min(1).max(10).describe('Pricing variants.'),
};

export const CommerceCheckoutLinkShape = {
  ...PersonaShape,
  postId: z.string().uuid().describe('Post.'),
  variantId: z.string().regex(/^plan_[A-Za-z0-9]+$/).describe('Picked variant.'),
};

export async function handleCommerceStatus(
  client: PostEngineerClient,
  args: { personaId: string },
): Promise<McpToolResponse> {
  return handleLibraryCall('commerce', 'status', () => whopStatus(client, args.personaId));
}

export async function handleCommerceProducts(
  client: PostEngineerClient,
  args: { personaId: string },
): Promise<McpToolResponse> {
  return handleLibraryCall('commerce', 'products', () => whopProducts(client, args.personaId));
}

export async function handleCommerceSales(
  client: PostEngineerClient,
  args: { personaId: string; postId?: string; days?: number },
): Promise<McpToolResponse> {
  return handleLibraryCall('commerce', 'sales', () => whopSales(client, args));
}

export async function handleCommerceCreateProduct(
  client: PostEngineerClient,
  args: Record<string, unknown>,
): Promise<McpToolResponse> {
  return handleLibraryCall(
    'commerce_write',
    'create_product',
    () => whopCreateProduct(client, args),
    'Whop product created and published. The user must pick one variant in the Post Engineer UI before tracked checkout links can be created.',
  );
}

export async function handleCommerceCheckoutLink(
  client: PostEngineerClient,
  args: Record<string, unknown>,
): Promise<McpToolResponse> {
  return handleLibraryCall(
    'commerce_write',
    'checkout_link',
    () => whopCreateCheckoutLink(client, args),
    'Tracked Whop checkout link created. Place it in the post description or first comment.',
  );
}
