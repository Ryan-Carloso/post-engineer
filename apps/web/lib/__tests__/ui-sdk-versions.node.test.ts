import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';
import { z } from 'zod';

const webPackageSchema = z.object({
  dependencies: z.object({ '@ui-sdk/core': z.string(), '@ui-sdk/react': z.string() }),
});

describe('@ui-sdk packages', () => {
  it('pins core and react to the same version, since a mismatch crashes the page when a select opens', () => {
    const { dependencies } = webPackageSchema.parse(
      JSON.parse(readFileSync(path.resolve(__dirname, '../../package.json'), 'utf8')),
    );
    expect(dependencies['@ui-sdk/react']).toBe(dependencies['@ui-sdk/core']);
  });
});
