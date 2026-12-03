jest.mock('../../src/services/authService');

const http = require('http');
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const authService = require('../../src/services/authService');
const { resolveTrustProxySetting, TRUST_PROXY } = require('../../src/config/runtime');
const {
  getAuthenticatedRateLimitKey,
  getExpensiveRateLimitKey
} = require('../../src/middleware/rateLimiter');

describe('user and tenant aware rate-limit keys', () => {
  test('uses authenticated identity rather than a shared proxy IP', () => {
    expect(getExpensiveRateLimitKey({
      userId: 'user-1', companyId: 'company-1', ip: '127.0.0.1'
    })).toBe('tenant_company-1_user_user-1');
  });

  test('derives general API identity from a verified bearer token', () => {
    authService.verifyAccessToken.mockReturnValue({ sub: 'user-2' });
    expect(getAuthenticatedRateLimitKey({
      headers: { authorization: 'Bearer token' }
    })).toBe('user_user-2');
  });
});

describe('Express trust proxy configuration for reverse-proxy rate limiting', () => {
  test('defaults to 1 hop and supports explicit override or disable', () => {
    expect(TRUST_PROXY).toBe(1);
    expect(resolveTrustProxySetting(undefined)).toBe(1);
    expect(resolveTrustProxySetting('')).toBe(1);
    expect(resolveTrustProxySetting('2')).toBe(2);
    expect(resolveTrustProxySetting('0')).toBe(false);
    expect(resolveTrustProxySetting('false')).toBe(false);
    expect(resolveTrustProxySetting('invalid')).toBe(1);
  });

  test('accepts X-Forwarded-For without express-rate-limit ValidationError and resolves real client IP', async () => {
    const app = express();
    app.set('trust proxy', resolveTrustProxySetting('1'));
    app.use(rateLimit({ windowMs: 60_000, max: 5, standardHeaders: true, legacyHeaders: false }));
    app.get('/ping', (req, res) => {
      res.status(200).json({ ip: req.ip });
    });

    const server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const { port } = server.address();
      const response = await new Promise((resolve, reject) => {
        const req = http.request(
          {
            hostname: '127.0.0.1',
            port,
            path: '/ping',
            method: 'GET',
            headers: { 'X-Forwarded-For': '203.0.113.42' }
          },
          (res) => {
            let body = '';
            res.on('data', (chunk) => { body += chunk; });
            res.on('end', () => resolve({ statusCode: res.statusCode, body: JSON.parse(body) }));
          }
        );
        req.on('error', reject);
        req.end();
      });

      expect(response.statusCode).toBe(200);
      expect(response.body.ip).toBe('203.0.113.42');
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
