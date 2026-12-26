import type { NextConfig } from "next";
import fs from "node:fs";
import path from "node:path";
import { EMBED_FRAME_ORIGINS } from "./lib/embed-frame-origins";
import { r2EndpointOrigin } from "./lib/storage/r2-endpoint";

function readPlatformVersion(): string {
  const injected = process.env.VERSION?.trim();
  if (injected) return injected;
  try {
    return fs.readFileSync(path.join(__dirname, "..", "..", "VERSION"), "utf8").trim() || "dev";
  } catch {
    return "dev";
  }
}

const SERVER_ONLY_PACKAGES = ['posthog-node'];

type RemotePatterns = NonNullable<NonNullable<NextConfig["images"]>["remotePatterns"]>;

function personaPhotoPatterns(): RemotePatterns {
  const patterns: RemotePatterns = [];
  const accountId = process.env.R2_ACCOUNT_ID?.trim();
  if (r2EndpointOrigin(process.env.R2_ENDPOINT) === null && accountId) {
    patterns.push({ protocol: "https", hostname: `${accountId}.r2.cloudflarestorage.com`, pathname: "/videos/personas/**" });
  }
  const supabase = r2EndpointOrigin(process.env.NEXT_PUBLIC_SUPABASE_URL);
  if (supabase?.startsWith("https://")) {
    patterns.push({ protocol: "https", hostname: new URL(supabase).hostname, pathname: "/storage/v1/object/sign/personas/**" });
  }
  return patterns;
}

function storageRemotePatterns(): RemotePatterns {
  const origin = r2EndpointOrigin(process.env.R2_ENDPOINT);
  if (origin === null) return [];
  const url = new URL(origin);
  const protocol = url.protocol === "http:" ? "http" : "https";
  return [{
    protocol,
    hostname: url.hostname,
    ...(url.port === "" ? {} : { port: url.port }),
    pathname: "/**",
  }];
}

function plainHttpOrigin(raw: string | undefined): string | null {
  const origin = r2EndpointOrigin(raw);
  return origin !== null && origin.startsWith("http://") ? origin : null;
}

function withConfiguredOrigins(sources: string): string {
  const origins = [r2EndpointOrigin(process.env.R2_ENDPOINT), plainHttpOrigin(process.env.NEXT_PUBLIC_SUPABASE_URL)];
  return [sources, ...origins.filter((origin) => origin !== null)].join(" ");
}
const SERVER_ONLY_BROWSER_STUB = './lib/server-only-browser-stub.ts';

export function emptyServerOnlyPackages(alias: Record<string, unknown> | undefined): Record<string, unknown> {
  return { ...alias, ...Object.fromEntries(SERVER_ONLY_PACKAGES.map((name) => [name, false])) };
}

function readBuiltAt(): string {
  const injected = process.env.BUILT_AT?.trim();
  if (injected) return injected;
  try {
    return fs.readFileSync(path.join(__dirname, ".built-at"), "utf8").trim();
  } catch {
    return "";
  }
}

const nextConfig: NextConfig = {
  output: "standalone",
  agentRules: false,
  env: {
    VERSION: readPlatformVersion(),
    PR_NUMBER: process.env.PR_NUMBER?.trim() ?? '',
    BUILD: process.env.BUILD?.trim() ?? '',
    COMMIT: process.env.COMMIT?.trim() ?? '',
    BUILT_AT: readBuiltAt(),
  },
  serverExternalPackages: ['googleapis', 'google-auth-library', 'sharp', ...SERVER_ONLY_PACKAGES],
  webpack: (config, { nextRuntime }) => {
    if (nextRuntime !== 'nodejs') config.resolve.alias = emptyServerOnlyPackages(config.resolve.alias);
    return config;
  },
  turbopack: {
    resolveAlias: Object.fromEntries(
      SERVER_ONLY_PACKAGES.map((name) => [name, { browser: SERVER_ONLY_BROWSER_STUB }]),
    ),
  },
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'avatars.githubusercontent.com',
      },
      {
        protocol: 'https',
        hostname: 'yt3.ggpht.com',
      },
      {
        protocol: 'https',
        hostname: '**.cdninstagram.com',
      },
      {
        protocol: 'https',
        hostname: 'yt3.googleusercontent.com',
      },
      {
        protocol: 'https',
        hostname: 'lh3.googleusercontent.com',
      },
      {
        protocol: 'https',
        hostname: '**.fbcdn.net',
      },
      {
        protocol: 'https',
        hostname: 'cdn.bsky.app',
      },
      {
        protocol: 'https',
        hostname: 'media.licdn.com',
      },
      {
        protocol: 'https',
        hostname: 'i.pinimg.com',
      },
      {
        protocol: 'https',
        hostname: 'media.fanvue.com',
      },
      {
        protocol: 'https',
        hostname: '**.media.tumblr.com',
      },
      {
        protocol: 'https',
        hostname: 'blogger.googleusercontent.com',
      },
      {
        protocol: 'https',
        hostname: '**.bp.blogspot.com',
      },
      {
        protocol: 'https',
        hostname: 'dev.to',
      },
      {
        protocol: 'https',
        hostname: 'media2.dev.to',
      },
      {
        protocol: 'https',
        hostname: 'dev-to-uploads.s3.amazonaws.com',
      },
      {
        protocol: 'https',
        hostname: 'cdn.hashnode.com',
      },
      ...storageRemotePatterns(),
      ...personaPhotoPatterns(),
    ],
  },
  async redirects() {
    return [
      { source: '/api-keys', destination: '/recipes', permanent: true },
      { source: '/posts/history', destination: '/posts', permanent: true },
      { source: '/experiments', destination: '/personas', permanent: false },
      { source: '/metrics', destination: '/personas', permanent: false },
      { source: '/accounts', destination: '/personas#networks', permanent: false },
      { source: '/prompts', destination: '/recipes#prompts', permanent: false },
      { source: '/personas/:id/:step(prompts|identidade|personalidade|roteiros|contas|resultados)', destination: '/personas/:id', permanent: false },
      { source: '/personas/:id/edit', destination: '/personas/:id', permanent: false },
      {
        source: '/persona',
        has: [{ type: 'query', key: 'edit', value: '(?<id>[^&]+)' }],
        destination: '/personas/:id',
        permanent: false,
      },
    ];
  },
  async headers() {
    const dev = process.env.NODE_ENV !== 'production';
    const instrumented = process.env.CYPRESS_COVERAGE === '1';
    const evalException = dev || instrumented ? " 'unsafe-eval'" : '';
    const csp = [
      "default-src 'self'",
      `script-src 'self' 'unsafe-inline'${evalException} https://*.posthog.com`,
      "worker-src 'self' blob:",
      "style-src 'self' 'unsafe-inline'",
      withConfiguredOrigins("img-src 'self' data: blob: https:"),
      withConfiguredOrigins("media-src 'self' data: blob: https:"),
      "font-src 'self' data:",
      withConfiguredOrigins("connect-src 'self' https: wss:"),
      `frame-src 'self' ${EMBED_FRAME_ORIGINS.join(' ')}`,
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join('; ');

    return [
      {
        source: '/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: csp },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=()',
          },
          ...(dev
            ? []
            : [
              {
                key: 'Strict-Transport-Security',
                value: 'max-age=63072000; includeSubDomains',
              },
            ]),
        ],
      },
      {
        source: '/api/:path*',
        headers: [
          { key: 'Access-Control-Allow-Origin', value: 'https://post-engineer.com' },
          { key: 'Access-Control-Allow-Methods', value: 'GET, POST, PUT, PATCH, DELETE, OPTIONS' },
          { key: 'Access-Control-Allow-Headers', value: 'Content-Type, Authorization' },
        ],
      },
    ];
  },
};

export default nextConfig;
