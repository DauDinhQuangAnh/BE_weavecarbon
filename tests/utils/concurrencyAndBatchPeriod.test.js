jest.mock('../../src/config/database', () => ({
  query: jest.fn(),
  connect: jest.fn()
}));

const { createConcurrencyLimiter } = require('../../src/modules/shared/concurrencyLimiter');
const { createBatchesService } = require('../../src/modules/assessments/batchesService');

describe('Concurrency limiter & batch reporting period', () => {
  test('createConcurrencyLimiter caps active concurrency and drains 20 parallel tasks cleanly', async () => {
    const limiter = createConcurrencyLimiter({
      name: 'test-pool',
      maxConcurrent: 4,
      maxQueue: 20,
      queueTimeoutMs: 5000
    });

    let active = 0;
    let peak = 0;

    const tasks = Array.from({ length: 20 }, (_, i) =>
      limiter.run(async () => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, 10));
        active -= 1;
        return i * 2;
      })
    );

    const results = await Promise.all(tasks);
    expect(peak).toBeLessThanOrEqual(4);
    expect(peak).toBeGreaterThanOrEqual(2);
    expect(results).toHaveLength(20);
    expect(results[19]).toBe(38);
    expect(limiter.getStats()).toMatchObject({ active: 0, queued: 0 });
  });

  test('createConcurrencyLimiter rejects overflow with 503 SERVICE_BUSY', async () => {
    const limiter = createConcurrencyLimiter({
      name: 'tiny-pool',
      maxConcurrent: 1,
      maxQueue: 1,
      queueTimeoutMs: 5000
    });

    let releaseFirst;
    const first = limiter.run(() => new Promise((resolve) => { releaseFirst = resolve; }));
    const second = limiter.run(async () => 'queued-ok');

    await expect(limiter.run(async () => 'overflow')).rejects.toMatchObject({
      statusCode: 503,
      code: 'SERVICE_BUSY'
    });

    releaseFirst('first-ok');
    expect(await first).toBe('first-ok');
    expect(await second).toBe('queued-ok');
  });

  test('BatchesService._resolvePublishedAtOverride resolves YYYY-MM batchPeriod and ISO publishedAt', () => {
    const svc = createBatchesService({ database: { query: jest.fn(), connect: jest.fn() } });
    expect(svc._resolvePublishedAtOverride({ batchPeriod: '2027-01' })).toBe('2027-01-15T00:00:00.000Z');
    expect(svc._resolvePublishedAtOverride({ publishedAt: '2027-02-03T10:00:00.000Z' })).toBe('2027-02-03T10:00:00.000Z');
    expect(svc._resolvePublishedAtOverride({ batchPeriod: 'invalid' })).toBeNull();
    expect(svc._resolvePublishedAtOverride({})).toBeNull();
  });
});
