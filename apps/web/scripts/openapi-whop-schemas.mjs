export function whopOperationSchemas({ success, object, str }) {
  const currencyTotal = object(
    {
      currency: str,
      gross: { type: 'string', description: 'Exact decimal string, gross before Whop fees and taxes.' },
      newSales: { type: 'integer' },
      renewals: { type: 'integer' },
    },
    ['currency', 'gross', 'newSales', 'renewals'],
  );
  const variant = object(
    {
      id: { type: 'string', description: 'Whop variant id (plan_ prefix).' },
      currency: str,
      initialPrice: str,
      renewalPrice: { type: 'string', nullable: true },
      billingPeriodDays: { type: 'integer', nullable: true },
      trialPeriodDays: { type: 'integer' },
      visibility: str,
    },
    ['id', 'currency', 'initialPrice', 'billingPeriodDays', 'trialPeriodDays', 'visibility'],
  );
  const product = object(
    {
      id: str,
      title: str,
      visibility: str,
      purchaseUrl: { type: 'string', nullable: true },
      variants: { type: 'array', items: variant },
    },
    ['id', 'title', 'visibility', 'purchaseUrl', 'variants'],
  );
  return {
    'GET /api/whop/status': {
      description:
        'Whop connection status for one persona. Connecting and variant picking happen in the Post Engineer UI only, never through the API.',
      response: success({
        connected: { type: 'boolean' },
        businessId: str,
        businessName: { type: 'string', nullable: true },
        status: { type: 'string', enum: ['connected', 'needs_reconnect'] },
        pickedVariantId: { type: 'string', nullable: true },
        pickedProductId: { type: 'string', nullable: true },
        reconnectCount: { type: 'integer' },
      }),
    },
    'GET /api/whop/products': {
      description: 'Products and pricing variants of the Whop business connected to one persona.',
      response: success({ products: { type: 'array', items: product } }),
    },
    'POST /api/whop/products': {
      description:
        'Create and publish a Whop product with pricing variants directly, no draft. Ask the user in chat first when the name or price is unclear. The user picks the variant in the UI before tracked checkout links can be created.',
      request: object(
        {
          personaId: { type: 'string', format: 'uuid' },
          title: { type: 'string', minLength: 1, maxLength: 80 },
          description: { type: 'string', maxLength: 1500 },
          variants: {
            type: 'array',
            minItems: 1,
            maxItems: 5,
            items: object(
              {
                currency: { type: 'string', description: 'ISO currency code, lowercase, for example usd.' },
                initialPrice: { type: 'string', description: 'Exact decimal string in major units.' },
                renewalPrice: { type: 'string', description: 'Exact decimal string; omit for one-time.' },
                billingPeriodDays: { type: 'integer', minimum: 1, maximum: 365 },
                trialPeriodDays: { type: 'integer', minimum: 0, maximum: 365 },
              },
              ['currency', 'initialPrice'],
            ),
          },
        },
        ['personaId', 'title', 'variants'],
      ),
      response: success({ product, alreadyExisted: { type: 'boolean' } }),
    },
    'POST /api/whop/checkout-links': {
      description:
        'Create the tracked Whop checkout link for one post with the variant the user picked in the UI. Place the returned URL in the post description or first comment so sales attribute to the post.',
      request: object(
        {
          personaId: { type: 'string', format: 'uuid' },
          postId: { type: 'string', format: 'uuid' },
          variantId: { type: 'string', description: 'Picked Whop variant id (plan_ prefix).' },
        },
        ['personaId', 'postId', 'variantId'],
      ),
      response: success({
        checkoutUrl: str,
        checkoutConfigurationId: str,
        variantId: str,
        postId: { type: 'string', format: 'uuid' },
      }),
    },
    'GET /api/whop/sales': {
      description:
        'Whop revenue for one persona, optionally one post, gross before Whop fees and taxes. Amounts are exact decimal strings grouped by currency.',
      response: success({
        connected: { type: 'boolean' },
        status: { type: 'string', enum: ['connected', 'needs_reconnect'], nullable: true },
        days: { type: 'integer' },
        label: str,
        byCurrency: { type: 'array', items: currencyTotal },
        byPost: {
          type: 'array',
          items: object(
            { postId: { type: 'string', nullable: true }, currency: str, gross: str, newSales: { type: 'integer' }, renewals: { type: 'integer' } },
            ['postId', 'currency', 'gross', 'newSales', 'renewals'],
          ),
        },
      }),
    },
  };
}
