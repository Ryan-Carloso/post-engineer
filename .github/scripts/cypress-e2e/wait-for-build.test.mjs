import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { waitForArtifact } from './wait-for-build.mjs';

function fakeClock() {
  let now = 0;
  return {
    clock: () => now,
    sleep: async (ms) => {
      now += ms;
    },
  };
}

describe('waitForArtifact', () => {
  it('returns as soon as the build artifact is uploaded', async () => {
    const { clock, sleep } = fakeClock();
    let artifactCalls = 0;
    let jobCalls = 0;
    await waitForArtifact({
      listArtifacts: async () => {
        artifactCalls += 1;
        return artifactCalls < 3 ? [] : [{ name: 'cypress-next-build', expired: false }];
      },
      listJobs: async () => {
        jobCalls += 1;
        return [{ name: 'cypress-build', status: 'in_progress', conclusion: null }];
      },
      artifactName: 'cypress-next-build',
      buildJob: 'cypress-build',
      timeoutMs: 1000,
      intervalMs: 10,
      sleep,
      clock,
    });
    assert.equal(artifactCalls, 3);
    assert.equal(jobCalls, 2);
  });

  it('fails fast when the build job completed without success', async () => {
    const { clock, sleep } = fakeClock();
    await assert.rejects(
      waitForArtifact({
        listArtifacts: async () => [],
        listJobs: async () => [{ name: 'cypress-build', status: 'completed', conclusion: 'failure' }],
        artifactName: 'cypress-next-build',
        buildJob: 'cypress-build',
        timeoutMs: 1000,
        intervalMs: 10,
        sleep,
        clock,
      }),
      /cypress-build finished with conclusion failure/,
    );
  });

  it('ignores expired artifacts and times out when none appear', async () => {
    const { clock, sleep } = fakeClock();
    await assert.rejects(
      waitForArtifact({
        listArtifacts: async () => [{ name: 'cypress-next-build', expired: true }],
        listJobs: async () => [{ name: 'cypress-build', status: 'queued', conclusion: null }],
        artifactName: 'cypress-next-build',
        buildJob: 'cypress-build',
        timeoutMs: 50,
        intervalMs: 10,
        sleep,
        clock,
      }),
      /timed out waiting for artifact cypress-next-build/,
    );
  });
});
