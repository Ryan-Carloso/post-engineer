import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ALLOWLIST_PATH, findViolations, isRouteFile, parseAllowlist, selectSources } from './check.mjs';
import { scanSource } from './scan.mjs';

const ROUTE_FILE = 'apps/web/app/api/example/route.ts';

const NO_BODY = `
  export const POST = async (request) => {
    const id = request.nextUrl.searchParams.get('id');
    return new Response(id ?? 'none');
  };
`;

const UNVALIDATED = `
  export const POST = async (request) => {
    const body = await request.json();
    return new Response(String(body.name));
  };
`;

const VALIDATED = `
  export const POST = async (request) => {
    const body = await request.json();
    validateExampleBody(body);
    return new Response(body.name);
  };
`;

function entryFor(file, method, kind = 'query-and-params-only') {
  return {
    file,
    method,
    kind,
    reason: 'Reads only query params and route params, never the request body fields.',
  };
}

test('a mutating handler with no body read passes without validation', () => {
  const scan = scanSource(ROUTE_FILE, NO_BODY);
  assert.equal(scan.hasBodyRead, false);
  assert.deepEqual(scan.methods.map((entry) => entry.method), ['POST']);
  assert.deepEqual(findViolations([scan], []), []);
});

test('a validate marker in the same file makes a body-reading handler pass', () => {
  const scan = scanSource(ROUTE_FILE, VALIDATED);
  assert.equal(scan.hasBodyRead, true);
  assert.equal(scan.validated, true);
  assert.deepEqual(findViolations([scan], []), []);
});

test('safeParse and parse calls count as validation markers', () => {
  const safe = scanSource(
    ROUTE_FILE,
    `
      export const PATCH = async (request) => {
        const body = await request.json();
        const parsed = exampleSchema.safeParse(body);
        return new Response(String(parsed.success));
      };
    `,
  );
  assert.deepEqual(findViolations([safe], []), []);

  const parsed = scanSource(
    ROUTE_FILE,
    `
      export const PUT = async (request) => {
        const body = await request.formData();
        const value = exampleSchema.parse(body);
        return new Response(String(value));
      };
    `,
  );
  assert.deepEqual(findViolations([parsed], []), []);
});

test('an unvalidated body-reading handler fails with file and method', () => {
  const scan = scanSource(ROUTE_FILE, UNVALIDATED);
  const violations = findViolations([scan], []);
  assert.equal(violations.length, 1);
  assert.equal(violations[0].file, ROUTE_FILE);
  assert.equal(violations[0].method, 'POST');
  assert.match(violations[0].message, /reads a request body without reaching validation/);
});

test('validation reached through the local import closure makes the handler pass', () => {
  const helperFile = 'apps/web/app/api/example/validate.ts';
  const scans = [
    scanSource(
      ROUTE_FILE,
      `
        import { readExample } from './validate';
        export const POST = async (request) => {
          const body = await request.json();
          return new Response(String(readExample(body)));
        };
      `,
    ),
    scanSource(
      helperFile,
      `
        export function readExample(body) {
          checkExampleBody(body);
          return body.name;
        }
      `,
    ),
  ];
  assert.deepEqual(findViolations(scans, []), []);
});

test('validation reached through a namespace-imported helper makes the handler pass', () => {
  const helperFile = 'apps/web/app/api/example/validate.ts';
  const scans = [
    scanSource(
      ROUTE_FILE,
      `
        import * as helpers from './validate';
        export const POST = async (request) => {
          const body = await request.json();
          return new Response(String(helpers.readExample(body)));
        };
      `,
    ),
    scanSource(
      helperFile,
      `
        export function readExample(body) {
          checkExampleBody(body);
          return body.name;
        }
      `,
    ),
  ];
  assert.deepEqual(findViolations(scans, []), []);
});

test('a namespace-imported helper that reads the body is still judged by its validation', () => {
  const helperFile = 'apps/web/app/api/example/validate.ts';
  const route = `
    import * as helpers from './validate';
    export const POST = async (request) => {
      const body = await helpers.readExampleBody(request);
      return new Response(String(body.name));
    };
  `;
  const validatingHelper = `
    export async function readExampleBody(request) {
      const body = await request.json();
      const parsed = exampleSchema.safeParse(body);
      if (!parsed.success) throw new Error('invalid body');
      return parsed.data;
    }
  `;
  assert.deepEqual(
    findViolations([scanSource(ROUTE_FILE, route), scanSource(helperFile, validatingHelper)], []),
    [],
  );

  const readingOnlyHelper = `
    export async function readExampleBody(request) {
      return request.json();
    }
  `;
  const violations = findViolations(
    [scanSource(ROUTE_FILE, route), scanSource(helperFile, readingOnlyHelper)],
    [],
  );
  assert.equal(violations.length, 1);
  assert.equal(violations[0].method, 'POST');
});

test('a namespace-imported helper without validation is still a violation', () => {
  const helperFile = 'apps/web/app/api/example/validate.ts';
  const scans = [
    scanSource(
      ROUTE_FILE,
      `
        import * as helpers from './validate';
        export const POST = async (request) => {
          const body = await request.json();
          return new Response(String(helpers.readExample(body)));
        };
      `,
    ),
    scanSource(
      helperFile,
      `
        export function readExample(body) {
          return body.name;
        }
      `,
    ),
  ];
  const violations = findViolations(scans, []);
  assert.equal(violations.length, 1);
  assert.equal(violations[0].method, 'POST');
});

test('validation deeper than the import closure depth does not count', () => {
  const files = [
    'apps/web/app/api/example/route.ts',
    'apps/web/app/api/example/a.ts',
    'apps/web/app/api/example/b.ts',
    'apps/web/app/api/example/c.ts',
    'apps/web/app/api/example/d.ts',
  ];
  const scans = [
    scanSource(
      files[0],
      `
        import { a } from './a';
        export const POST = async (request) => {
          const body = await request.json();
          return new Response(String(a(body)));
        };
      `,
    ),
    scanSource(files[1], `import { b } from './b'; export function a(x) { return b(x); }`),
    scanSource(files[2], `import { c } from './c'; export function b(x) { return c(x); }`),
    scanSource(files[3], `import { d } from './d'; export function c(x) { return d(x); }`),
    scanSource(files[4], `export function d(x) { validateDeep(x); return x; }`),
  ];
  const violations = findViolations(scans, []);
  assert.equal(violations.length, 1);
  assert.equal(violations[0].method, 'POST');
});

test('an allowlisted handler passes and stale entries fail', () => {
  const entry = entryFor(ROUTE_FILE, 'POST', 'webhook-signature-verified');
  assert.deepEqual(findViolations([scanSource(ROUTE_FILE, UNVALIDATED)], [entry]), []);

  const staleValidated = findViolations([scanSource(ROUTE_FILE, VALIDATED)], [entry]);
  assert.equal(staleValidated.length, 1);
  assert.equal(staleValidated[0].file, ALLOWLIST_PATH);
  assert.match(staleValidated[0].message, /is stale/);

  const staleNoBody = findViolations([scanSource(ROUTE_FILE, NO_BODY)], [entry]);
  assert.equal(staleNoBody.length, 1);
  assert.match(staleNoBody[0].message, /is stale/);

  const missing = findViolations([], [entry]);
  assert.equal(missing.length, 1);
  assert.equal(missing[0].file, ALLOWLIST_PATH);
  assert.match(missing[0].message, /names no mutating route handler/);
});

test('allowlist entries must carry a known method and kind, a real reason and no extra keys', () => {
  const entry = entryFor(ROUTE_FILE, 'POST');
  assert.deepEqual(parseAllowlist([entry]), { entries: [entry], errors: [] });
  const cases = [
    [{ ...entry, method: 'GET' }, /method must be one of/],
    [{ ...entry, kind: 'because' }, /kind must be one of/],
    [{ ...entry, reason: 'too short' }, /reason must explain/],
    [{ ...entry, file: 'apps/web/lib/example.ts' }, /file must be a route file/],
    [{ ...entry, approvedBy: 'me' }, /exactly the keys/],
    ['route', /must be an object/],
  ];
  for (const [badEntry, pattern] of cases) {
    const { entries, errors } = parseAllowlist([badEntry]);
    assert.equal(entries.length, 0);
    assert.match(errors[0], pattern);
  }
  assert.match(parseAllowlist({}).errors[0], /must be a JSON array/);
  assert.match(parseAllowlist([entry, entry]).errors[0], /duplicates POST/);
});

test('validation is per handler: one validated handler does not bless its sibling', () => {
  const scan = scanSource(
    ROUTE_FILE,
    `
      export const POST = async (request) => {
        const body = await request.json();
        validateExampleBody(body);
        return new Response(body.name);
      };
      export const PATCH = async (request) => {
        const body = await request.json();
        return new Response(String(body.name));
      };
    `,
  );
  const violations = findViolations([scan], []);
  assert.equal(violations.length, 1);
  assert.equal(violations[0].method, 'PATCH');
});

test('request.text() counts as a body read and JSON.parse alone is not validation', () => {
  const unvalidated = scanSource(
    ROUTE_FILE,
    `
      export const POST = async (request) => {
        const body = JSON.parse(await request.text());
        return new Response(String(body.name));
      };
    `,
  );
  assert.equal(findViolations([unvalidated], []).length, 1);

  const validated = scanSource(
    ROUTE_FILE,
    `
      export const POST = async (request) => {
        const body = JSON.parse(await request.text());
        const parsed = exampleSchema.safeParse(body);
        return new Response(String(parsed.success));
      };
    `,
  );
  assert.deepEqual(findViolations([validated], []), []);
});

test('response.clone().json() reads the response, not the request body', () => {
  const scan = scanSource(
    ROUTE_FILE,
    `
      import { NextResponse } from 'next/server';
      export const POST = async (request) => {
        const response = NextResponse.json({ ok: true });
        const peek = await response.clone().json();
        return new Response(String(peek.ok));
      };
    `,
  );
  assert.equal(scan.methods[0].hasBodyRead, false);
  assert.deepEqual(findViolations([scan], []), []);
});

test('request.clone().json() still counts as a body read', () => {
  const scan = scanSource(
    ROUTE_FILE,
    `
      export const POST = async (request) => {
        const body = await request.clone().json();
        return new Response(String(body.name));
      };
    `,
  );
  assert.equal(scan.methods[0].hasBodyRead, true);
  assert.equal(findViolations([scan], []).length, 1);
});

test('NextResponse.json builds a response, not a body read', () => {
  const scan = scanSource(
    ROUTE_FILE,
    `
      import { NextResponse } from 'next/server';
      export const POST = async (request) => {
        const id = request.nextUrl.searchParams.get('id');
        return NextResponse.json({ id });
      };
    `,
  );
  assert.equal(scan.methods[0].hasBodyRead, false);
  assert.deepEqual(findViolations([scan], []), []);
});

test('a DELETE handler that reads a body must validate it', () => {
  const scan = scanSource(
    ROUTE_FILE,
    `
      export const DELETE = async (request) => {
        const body = await request.json();
        return new Response(String(body.name));
      };
    `,
  );
  const violations = findViolations([scan], []);
  assert.equal(violations.length, 1);
  assert.equal(violations[0].method, 'DELETE');
});

test('validation inside a same-file helper the handler calls counts for that handler', () => {
  const scan = scanSource(
    ROUTE_FILE,
    `
      async function readValidatedBody(request) {
        const body = await request.json();
        validateExampleBody(body);
        return body;
      }
      export const POST = async (request) => {
        const body = await readValidatedBody(request);
        return new Response(body.name);
      };
    `,
  );
  assert.equal(scan.methods[0].validated, true);
  assert.deepEqual(findViolations([scan], []), []);
});

test('a wrapped handler const resolves the wrapped same-file function', () => {
  const unvalidated = scanSource(
    ROUTE_FILE,
    `
      async function postHandler(request) {
        const body = await request.json();
        return new Response(String(body.name));
      }
      export const POST = withApiErrorReporting('POST /api/example', postHandler, {});
    `,
  );
  assert.equal(unvalidated.methods.length, 1);
  assert.equal(findViolations([unvalidated], []).length, 1);

  const validated = scanSource(
    ROUTE_FILE,
    `
      async function postHandler(request) {
        const body = await request.json();
        validateExampleBody(body);
        return new Response(body.name);
      }
      export const POST = withApiErrorReporting('POST /api/example', postHandler, {});
    `,
  );
  assert.deepEqual(findViolations([validated], []), []);
});

test('validation inside a nested arrow that is never called does not count', () => {
  const scan = scanSource(
    ROUTE_FILE,
    `
      export const POST = async (request) => {
        const body = await request.json();
        const check = () => validateExampleBody(body);
        return new Response(String(body.name));
      };
    `,
  );
  assert.equal(findViolations([scan], []).length, 1);
});

test('a validate call through a namespace object counts', () => {
  const scan = scanSource(
    ROUTE_FILE,
    `
      export const POST = async (request) => {
        const body = await request.json();
        helpers.validateExampleBody(body);
        return new Response(body.name);
      };
    `,
  );
  assert.deepEqual(findViolations([scan], []), []);
});

test('a handler delegating the body read to an imported helper is judged by that helper', () => {
  const helperFile = 'apps/web/app/api/example/read.ts';
  const route = `
    import { readExampleBody } from './read';
    export const POST = async (request) => {
      const body = await readExampleBody(request);
      return new Response(String(body.name));
    };
  `;
  const validatingHelper = `
    export async function readExampleBody(request) {
      const body = await request.json();
      const parsed = exampleSchema.safeParse(body);
      if (!parsed.success) throw new Error('invalid body');
      return parsed.data;
    }
  `;
  assert.deepEqual(
    findViolations([scanSource(ROUTE_FILE, route), scanSource(helperFile, validatingHelper)], []),
    [],
  );

  const readingOnlyHelper = `
    export async function readExampleBody(request) {
      return request.json();
    }
  `;
  const violations = findViolations(
    [scanSource(ROUTE_FILE, route), scanSource(helperFile, readingOnlyHelper)],
    [],
  );
  assert.equal(violations.length, 1);
  assert.equal(violations[0].method, 'POST');
});

test('a write before the validation call in the same handler is a violation even when validation exists', () => {
  const scan = scanSource(
    ROUTE_FILE,
    `
      export const POST = async (request, supabase) => {
        const body = await request.json();
        await supabase.from('rows').insert({ name: body.name });
        validateExampleBody(body);
        return new Response('ok');
      };
    `,
  );
  const violations = findViolations([scan], []);
  assert.equal(violations.length, 1);
  assert.match(violations[0].message, /writes before validating/);
});

test('validation before the write passes the order check', () => {
  const scan = scanSource(
    ROUTE_FILE,
    `
      export const POST = async (request, supabase) => {
        const body = await request.json();
        validateExampleBody(body);
        await supabase.from('rows').insert({ name: body.name });
        return new Response('ok');
      };
    `,
  );
  assert.deepEqual(findViolations([scan], []), []);
});

test('an imported non-validating helper does not borrow validation from a sibling export in the same module', () => {
  const helperFile = 'apps/web/app/api/example/validate.ts';
  const scans = [
    scanSource(
      ROUTE_FILE,
      `
        import { readExample } from './validate';
        export const POST = async (request) => {
          const body = await request.json();
          return new Response(String(readExample(body)));
        };
      `,
    ),
    scanSource(
      helperFile,
      `
        export function readExample(body) {
          return body.name;
        }
        export function validateExample(body) {
          checkExampleBody(body);
          return body;
        }
      `,
    ),
  ];
  const violations = findViolations(scans, []);
  assert.equal(violations.length, 1);
  assert.equal(violations[0].method, 'POST');
});

test('validation through an imported binding that delegates to another imported validator counts', () => {
  const scans = [
    scanSource(
      ROUTE_FILE,
      `
        import { a } from './a';
        export const POST = async (request) => {
          const body = await request.json();
          return new Response(String(a(body)));
        };
      `,
    ),
    scanSource('apps/web/app/api/example/a.ts', `import { b } from './b'; export function a(x) { return b(x); }`),
    scanSource(
      'apps/web/app/api/example/b.ts',
      `
        export function b(x) {
          checkDeep(x);
          return x;
        }
      `,
    ),
  ];
  assert.deepEqual(findViolations(scans, []), []);
});

test('a write inside a same-file helper before validation is a violation', () => {
  const scan = scanSource(
    ROUTE_FILE,
    `
      async function insertRow(supabase, body) {
        await supabase.from('rows').insert({ name: body.name });
      }
      export const POST = async (request, supabase) => {
        const body = await request.json();
        await insertRow(supabase, body);
        validateExampleBody(body);
        return new Response('ok');
      };
    `,
  );
  const violations = findViolations([scan], []);
  assert.equal(violations.length, 1);
  assert.match(violations[0].message, /writes before validating/);
});

test('a success response returned before the validation call is a violation even when validation exists', () => {
  const scan = scanSource(
    ROUTE_FILE,
    `
      import { NextResponse } from 'next/server';
      export const POST = async (request) => {
        const body = await request.json();
        return NextResponse.json({ name: body.name });
        validateExampleBody(body);
      };
    `,
  );
  const violations = findViolations([scan], []);
  assert.equal(violations.length, 1);
  assert.match(violations[0].message, /validates the request body after returning a success response/);
});

test('validation before the success response passes the response order check', () => {
  const scan = scanSource(
    ROUTE_FILE,
    `
      import { NextResponse } from 'next/server';
      export const POST = async (request) => {
        const body = await request.json();
        validateExampleBody(body);
        return NextResponse.json({ name: body.name });
      };
    `,
  );
  assert.deepEqual(findViolations([scan], []), []);
});

test('a new NextResponse success response returned before validation is a violation', () => {
  const scan = scanSource(
    ROUTE_FILE,
    `
      import { NextResponse } from 'next/server';
      export const POST = async (request) => {
        const body = await request.json();
        return new NextResponse(null, { status: 204 });
        validateExampleBody(body);
      };
    `,
  );
  const violations = findViolations([scan], []);
  assert.equal(violations.length, 1);
  assert.match(violations[0].message, /validates the request body after returning a success response/);
});

test('validation inside the returned success expression passes the response order check', () => {
  const scan = scanSource(
    ROUTE_FILE,
    `
      import { NextResponse } from 'next/server';
      export const POST = async (request) => {
        const body = await request.json();
        return NextResponse.json({ data: exampleBodySchema.parse(body) });
      };
    `,
  );
  assert.deepEqual(findViolations([scan], []), []);
});

test('an apiErrorResponse guard before validation does not trip the response order check', () => {
  const scan = scanSource(
    ROUTE_FILE,
    `
      import { NextResponse } from 'next/server';
      export const POST = async (request) => {
        if (request.headers.get('x-blocked') === '1') {
          return apiErrorResponse(401, 'Blocked.', { route: 'POST /api/example' });
        }
        const body = await request.json();
        validateExampleBody(body);
        return NextResponse.json({ name: body.name });
      };
    `,
  );
  assert.deepEqual(findViolations([scan], []), []);
});

test('an error-status NextResponse guard before validation does not trip the response order check', () => {
  const scan = scanSource(
    ROUTE_FILE,
    `
      import { NextResponse } from 'next/server';
      export const POST = async (request) => {
        const body = await request.json();
        if (body.locked === true) {
          return NextResponse.json({ error: 'locked' }, { status: 409 });
        }
        validateExampleBody(body);
        return NextResponse.json({ name: body.name });
      };
    `,
  );
  assert.deepEqual(findViolations([scan], []), []);
});

test('building the success response through a same-file helper before validation is a violation', () => {
  const scan = scanSource(
    ROUTE_FILE,
    `
      import { NextResponse } from 'next/server';
      function okResponse(body) {
        return NextResponse.json({ name: body.name });
      }
      export const POST = async (request) => {
        const body = await request.json();
        const response = okResponse(body);
        validateExampleBody(body);
        return response;
      };
    `,
  );
  const violations = findViolations([scan], []);
  assert.equal(violations.length, 1);
  assert.match(violations[0].message, /after returning a success response/);
});

test('selectSources and isRouteFile keep production route closure files only', () => {
  assert.equal(isRouteFile('apps/web/app/api/example/route.ts'), true);
  assert.equal(isRouteFile('apps/web/app/api/example/handler.ts'), false);
  assert.equal(isRouteFile('apps/web/lib/example/route.ts'), false);
  assert.deepEqual(
    selectSources([
      'apps/web/app/api/a/route.ts',
      'apps/web/lib/pipeline-posts.ts',
      'apps/web/lib/__tests__/pipeline-posts.test.ts',
      'apps/web/lib/supabase/database.gen.ts',
      'apps/mcp/src/index.ts',
    ]),
    ['apps/web/app/api/a/route.ts', 'apps/web/lib/pipeline-posts.ts'],
  );
});
