const { createAppError } = require('./errors');

/**
 * Lightweight bounded concurrency semaphore to protect CPU/RAM/upstream AI
 * quotas under burst traffic (Scan AI, PDF generation, etc.) without adding
 * external dependencies.
 */
function createConcurrencyLimiter({
  name = 'limiter',
  maxConcurrent = 6,
  maxQueue = 24,
  queueTimeoutMs = 30000
} = {}) {
  let active = 0;
  const queue = [];

  function drainNext() {
    if (active >= maxConcurrent || queue.length === 0) return;
    const next = queue.shift();
    if (!next) return;
    if (next.timer) clearTimeout(next.timer);
    if (next.settled) {
      drainNext();
      return;
    }
    next.settled = true;
    active += 1;
    next.resolve();
  }

  function acquire() {
    if (active < maxConcurrent) {
      active += 1;
      return Promise.resolve();
    }

    if (queue.length >= maxQueue) {
      return Promise.reject(
        createAppError(`System is currently busy processing ${name} requests. Please retry shortly.`, {
          statusCode: 503,
          code: 'SERVICE_BUSY'
        })
      );
    }

    return new Promise((resolve, reject) => {
      const entry = {
        resolve,
        reject,
        settled: false,
        timer: null
      };

      if (queueTimeoutMs > 0) {
        entry.timer = setTimeout(() => {
          if (entry.settled) return;
          entry.settled = true;
          const idx = queue.indexOf(entry);
          if (idx >= 0) queue.splice(idx, 1);
          reject(
            createAppError(`Timed out waiting for ${name} processing slot. Please retry shortly.`, {
              statusCode: 503,
              code: 'SERVICE_BUSY'
            })
          );
        }, queueTimeoutMs);
        if (typeof entry.timer.unref === 'function') {
          entry.timer.unref();
        }
      }

      queue.push(entry);
    });
  }

  function release() {
    active = Math.max(0, active - 1);
    drainNext();
  }

  async function run(fn) {
    await acquire();
    try {
      return await fn();
    } finally {
      release();
    }
  }

  function getStats() {
    return {
      name,
      active,
      queued: queue.length,
      maxConcurrent,
      maxQueue
    };
  }

  return { run, getStats };
}

module.exports = {
  createConcurrencyLimiter
};
