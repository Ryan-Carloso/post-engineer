import { defineConfig } from 'cypress';
import registerCodeCoverageTasks from '@cypress/code-coverage/task';
import { loadEnvConfig } from '@next/env';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { shouldCaptureUiScreenshots } from './cypress/capture-mode';
import {
  fakeNetworkCalls,
  resetFakeNetwork,
  scriptFakeNetworkFailure,
  startFakeNetworkTask,
} from './cypress/support/fake-network/tasks';
import { fireSlotWakeup } from './cypress/support/native-fire/tasks';
import { readSeededSlot, seedNativeScenario, setE2EAccess } from './cypress/support/native-seed/tasks';

loadEnvConfig(process.cwd());

interface SaveDownloadedVideoTask {
  filename: string;
  base64: string;
  contentType: string;
}

interface SavedVideoInfo {
  path: string;
  bytes: number;
  isMp4: boolean;
}

const MIN_VIDEO_BYTES = 100_000;

export default defineConfig({
  e2e: {
    baseUrl: 'http://localhost:3434',
    supportFile: 'cypress/support/e2e.ts',
    specPattern: 'cypress/e2e/**/*.cy.ts',
    video: false,
    retries: { runMode: 2, openMode: 0 },
    screenshotOnRunFailure: true,
    expose: {
      supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
      supabaseAnonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
      captureUiScreenshots: shouldCaptureUiScreenshots(process.env),
      fakeNetworks: process.env.E2E_FAKE_NETWORKS === '1',
      codeCoverage: {
        url: '/api/coverage',
        include: [
          'app/**/page.tsx',
          'app/**/layout.tsx',
          'app/providers.tsx',
          'components/**/*.tsx',
          'lib/api.ts',
          'lib/hooks.ts',
          'lib/i18n/**/*.{ts,tsx}',
          'lib/store.ts',
          'lib/ui.tsx',
        ],
      },
    },
    env: {
      e2eTestEmail: process.env.E2E_TEST_EMAIL,
      e2eTestPassword: process.env.E2E_TEST_PASSWORD,
    },
    setupNodeEvents(on, config) {
      registerCodeCoverageTasks(on, config);
      on('task', {
        'fakeNetwork:start': (): ReturnType<typeof startFakeNetworkTask> => startFakeNetworkTask(),
        'fakeNetwork:calls': (): ReturnType<typeof fakeNetworkCalls> => fakeNetworkCalls(),
        'fakeNetwork:reset': (): ReturnType<typeof resetFakeNetwork> => resetFakeNetwork(),
        'fakeNetwork:failNext': (rule: unknown): ReturnType<typeof scriptFakeNetworkFailure> =>
          scriptFakeNetworkFailure(rule),
        'native:seed': (scenario: unknown): ReturnType<typeof seedNativeScenario> => seedNativeScenario(scenario),
        'native:slot': (slotId: unknown): ReturnType<typeof readSeededSlot> => readSeededSlot(slotId),
        'native:access': (input: unknown): ReturnType<typeof setE2EAccess> => setE2EAccess(input),
        'native:fire': (slotId: unknown): ReturnType<typeof fireSlotWakeup> => fireSlotWakeup(slotId),
        logE2EPasswordGrant(attempt: unknown): null {
          if (typeof attempt !== 'number' || !Number.isInteger(attempt) || attempt < 1) {
            throw new Error('logE2EPasswordGrant expected a positive attempt number');
          }
          process.stdout.write(`[e2e] supabase password grant attempt ${attempt}\n`);
          return null;
        },
        async saveDownloadedVideo({ filename, base64, contentType }: SaveDownloadedVideoTask): Promise<SavedVideoInfo> {
          if (!/^video\//i.test(contentType)) {
            throw new Error(`Unexpected video content type: ${contentType}`);
          }
          const buffer = Buffer.from(base64, 'base64');
          if (buffer.length < MIN_VIDEO_BYTES) {
            throw new Error(`Downloaded video is too small: ${buffer.length} bytes`);
          }
          const isMp4 = buffer.subarray(4, 8).toString('latin1') === 'ftyp';
          if (!isMp4) {
            throw new Error('Downloaded file is missing the MP4 ftyp signature');
          }
          const safeName = path.basename(filename);
          const outputPath = path.resolve(config.projectRoot, 'cypress/downloads', safeName);
          await writeFile(outputPath, buffer);
          return { path: outputPath, bytes: buffer.length, isMp4 };
        },
      });
      return config;
    },
  },
});
