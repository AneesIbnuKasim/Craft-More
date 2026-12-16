import test from 'node:test';
import assert from 'node:assert/strict';

process.env.MONGODB_URI ??= 'mongodb://127.0.0.1:27017/craft-more-cookie-test';
process.env.SESSION_SECRET ??= 'test-session-secret-that-is-long-enough-123456';

const { normalizeCookieDomain, sessionCookieOptions } = await import('../server/src/config/env.js');

test('placeholder cookie domains are omitted', () => {
  for (const value of ['', 'Empty', 'none', 'null', 'undefined', 'false', 'N/A']) {
    assert.equal(normalizeCookieDomain(value), undefined);
  }
  assert.equal(normalizeCookieDomain(undefined), undefined);
  assert.equal(normalizeCookieDomain('https://craft-more-discount.onrender.com'), undefined);
});

test('production session cookies retain secure attributes without an invalid domain', () => {
  const options = sessionCookieOptions({ secure: true, sameSite: 'none', domain: 'Empty', maxAge: 604800000 });
  assert.equal(options.httpOnly, true);
  assert.equal(options.secure, true);
  assert.equal(options.sameSite, 'none');
  assert.equal(options.maxAge, 604800000);
  assert.equal(Object.hasOwn(options, 'domain'), false);
});

test('valid cookie domains remain available when explicitly configured', () => {
  const options = sessionCookieOptions({ secure: true, sameSite: 'none', domain: '.example.com', maxAge: 1000 });
  assert.equal(options.domain, '.example.com');
});
