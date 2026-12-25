import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { actionDescription, movedTo, registerActionTool } from './action-tool.js';
import type { PostEngineerClient } from './client.js';
import { READ_ONLY, DESTRUCTIVE, titled } from './tool-annotations.js';
import {
  CommerceCheckoutLinkShape,
  CommerceCreateProductShape,
  CommerceProductsShape,
  CommerceSalesShape,
  CommerceStatusShape,
  handleCommerceCheckoutLink,
  handleCommerceCreateProduct,
  handleCommerceProducts,
  handleCommerceSales,
  handleCommerceStatus,
} from './tools-commerce.js';

const COMMERCE_READ_SPECS = {
  status: CommerceStatusShape,
  products: CommerceProductsShape,
  sales: CommerceSalesShape,
};

const COMMERCE_WRITE_SPECS = {
  create_product: CommerceCreateProductShape,
  checkout_link: CommerceCheckoutLinkShape,
};

export function registerCommerceTools(server: McpServer, client: PostEngineerClient): void {
  registerActionTool(
    server,
    'commerce',
    actionDescription(
      'Whop commerce, read-only: connection status, products, revenue per post and persona (gross before Whop fees and taxes). Connect and variant picking happen in the Post Engineer UI only.',
      COMMERCE_READ_SPECS,
    ),
    COMMERCE_READ_SPECS,
    titled(READ_ONLY, 'Read commerce'),
    {
      status: async (args) => handleCommerceStatus(client, args),
      products: async (args) => handleCommerceProducts(client, args),
      sales: async (args) => handleCommerceSales(client, args),
    },
    { movedActions: movedTo('commerce_write', COMMERCE_WRITE_SPECS) },
  );

  registerActionTool(
    server,
    'commerce_write',
    actionDescription(
      'Whop commerce write: create_product publishes a product and pricing variants directly (ask the user in chat when name or price is unclear); checkout_link creates the tracked checkout link for a post with the picked variant.',
      COMMERCE_WRITE_SPECS,
    ),
    COMMERCE_WRITE_SPECS,
    titled(DESTRUCTIVE, 'Write commerce'),
    {
      create_product: async (args) => handleCommerceCreateProduct(client, args),
      checkout_link: async (args) => handleCommerceCheckoutLink(client, args),
    },
    { movedActions: movedTo('commerce', COMMERCE_READ_SPECS) },
  );
}
