/**
 * ML-DSA-65 Portal tokens (Companion Hub ADR 004): `verifyToken` and `verifyBearer` accept a
 * token Portal signed with ML-DSA-65, refuse an Ed25519 one unless the operator turned the
 * requirement off, and run the same claim checks on both.
 *
 * `testdata/portal-ml-dsa-65-token.json` was made by Portal's own signer from the seed of 32 bytes
 * of 0x01 (copied from CI-Server's portalMlDsa.spec.ts). Its claims are iss https://hub.test,
 * aud ci-server, sub portal-sub-1, and it expires in 2100.
 */
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { exportJWK, generateKeyPair, SignJWT, type JSONWebKeySet, type JWK } from 'jose';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { ANONYMOUS, MlDsaRequiredError, verifyBearer, verifyToken, type OidcConfig } from '../src/auth.js';
import { isMlDsaToken, type PortalKeySource } from '../src/portal-ml-dsa.js';

const vector = JSON.parse(
  readFileSync(new URL('./testdata/portal-ml-dsa-65-token.json', import.meta.url), 'utf8'),
) as { kid: string; token: string };

const ISSUER = 'https://hub.test';
const cfg: OidcConfig = { issuer: ISSUER, jwksUri: `${ISSUER}/api/auth/jwks`, audience: ['ci-server'], requireMlDsa: true };

const b64 = (bytes: Uint8Array | string) => Buffer.from(bytes).toString('base64url');
const portalKey = ml_dsa65.keygen(new Uint8Array(32).fill(1));
const otherKey = ml_dsa65.keygen(new Uint8Array(32).fill(2));

const mlDsaJwk = (publicKey: Uint8Array, kid = vector.kid): JWK =>
  ({ kty: 'AKP', alg: 'ML-DSA-65', kid, pub: b64(publicKey), use: 'sig' }) as JWK;

/** A key source shaped like jose's remote key set. */
function source(keys: JWK[]): PortalKeySource & { reload: ReturnType<typeof vi.fn> } {
  const set: JSONWebKeySet = { keys };
  return { jwks: () => set, reload: vi.fn(async () => {}), fresh: true, coolingDown: false };
}

/** Sign claims with ML-DSA-65 the way Portal does: pure mode, empty context. */
function signMlDsa(claims: Record<string, unknown>, secretKey = portalKey.secretKey, kid = vector.kid): string {
  const input = `${b64(JSON.stringify({ alg: 'ML-DSA-65', kid }))}.${b64(JSON.stringify(claims))}`;
  const signature = ml_dsa65.sign(new TextEncoder().encode(input), secretKey, { context: new Uint8Array(0) });
  return `${input}.${b64(signature)}`;
}

const now = () => Math.floor(Date.now() / 1000);
const claims = (extra: Record<string, unknown> = {}) => ({
  iss: ISSUER,
  aud: 'ci-server',
  sub: 'user_pq',
  iat: now(),
  exp: now() + 300,
  ...extra,
});

describe('verifyToken with an ML-DSA-65 token', () => {
  it('accepts the token Portal signed (the real test vector)', async () => {
    const ctx = await verifyToken(vector.token, cfg, new Uint8Array(), source([mlDsaJwk(portalKey.publicKey)]));

    expect(ctx.subject).toBe('portal-sub-1');
    expect(ctx.token).toBe(vector.token);
  });

  it('finds the key by kid among the Ed25519 keys Portal also lists', async () => {
    const ed = { kty: 'OKP', crv: 'Ed25519', alg: 'EdDSA', kid: 'ed-1', x: 'A'.repeat(43) } as JWK;
    const ctx = await verifyToken(
      vector.token,
      cfg,
      new Uint8Array(),
      source([ed, mlDsaJwk(otherKey.publicKey, 'other'), mlDsaJwk(portalKey.publicKey)]),
    );

    expect(ctx.subject).toBe('portal-sub-1');
  });

  it('refuses a signature from another key, a tampered payload, and a token with no key set', async () => {
    const keys = source([mlDsaJwk(portalKey.publicKey)]);
    const [h, , s] = vector.token.split('.');
    const tampered = `${h}.${b64(JSON.stringify(claims({ sub: 'someone-else' })))}.${s}`;

    await expect(verifyToken(signMlDsa(claims(), otherKey.secretKey), cfg, new Uint8Array(), keys)).rejects.toThrow();
    await expect(verifyToken(tampered, cfg, new Uint8Array(), keys)).rejects.toThrow();
    await expect(verifyToken(vector.token, cfg, new Uint8Array())).rejects.toThrow();
  });

  it('refuses a token whose kid is not in the key set, after one reload', async () => {
    const keys = source([mlDsaJwk(portalKey.publicKey, 'old-kid')]);

    await expect(verifyToken(vector.token, cfg, new Uint8Array(), keys)).rejects.toThrow();
    expect(keys.reload).toHaveBeenCalledTimes(1);
  });

  it('runs the same claim checks as for Ed25519: issuer, audience, expiry, subject', async () => {
    const keys = source([mlDsaJwk(portalKey.publicKey)]);
    const check = (c: Record<string, unknown>) => verifyToken(signMlDsa(c), cfg, new Uint8Array(), keys);

    await expect(check(claims())).resolves.toMatchObject({ subject: 'user_pq' });
    await expect(check(claims({ iss: 'https://evil.test' }))).rejects.toThrow();
    await expect(check(claims({ aud: 'companion-atlas-history' }))).rejects.toThrow();
    await expect(check(claims({ exp: now() - 60 }))).rejects.toThrow();
    const { exp: _exp, ...noExp } = claims();
    await expect(check(noExp)).rejects.toThrow();
    const { sub: _sub, ...noSub } = claims();
    await expect(check(noSub)).rejects.toThrow();
    await expect(check(claims({ sub: 'anonymous' }))).rejects.toThrow();
  });

  it('refuses a good Ed25519 token, and takes it with the requirement off', async () => {
    const { publicKey, privateKey } = await generateKeyPair('EdDSA');
    const token = await new SignJWT(claims()).setProtectedHeader({ alg: 'EdDSA' }).sign(privateKey);

    await expect(verifyToken(token, cfg, publicKey)).rejects.toBeInstanceOf(MlDsaRequiredError);
    await expect(verifyToken(token, { ...cfg, requireMlDsa: false }, publicKey)).resolves.toMatchObject({ subject: 'user_pq' });
  });

  it('tells ML-DSA-65 tokens apart by header, and never throws on garbage', () => {
    expect(isMlDsaToken(vector.token)).toBe(true);
    expect(isMlDsaToken('not-a-jwt')).toBe(false);
    expect(isMlDsaToken(`${b64(JSON.stringify({ alg: 'EdDSA' }))}.e30.sig`)).toBe(false);
  });
});

describe('verifyBearer against a live JWKS that lists Ed25519 and ML-DSA-65 keys, as Portal publishes', () => {
  let server: Server;
  let edToken: (sub: string) => Promise<string>;
  const prev = { ...process.env };

  beforeAll(async () => {
    const { publicKey, privateKey } = await generateKeyPair('EdDSA', { extractable: true });
    const edJwk = { ...(await exportJWK(publicKey)), kid: 'ed-1', alg: 'EdDSA', use: 'sig' };
    const jwks = { keys: [edJwk, mlDsaJwk(portalKey.publicKey)] };
    server = createServer((req, res) => {
      res.writeHead(req.url?.endsWith('/jwks') ? 200 : 404, { 'content-type': 'application/json' });
      res.end(JSON.stringify(jwks));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    process.env.COMPANION_OIDC_ISSUER = ISSUER;
    process.env.COMPANION_OIDC_JWKS_URI = `http://127.0.0.1:${port}/api/auth/jwks`;
    process.env.COMPANION_OIDC_AUDIENCE = 'ci-server';
    edToken = (sub) =>
      new SignJWT({})
        .setProtectedHeader({ alg: 'EdDSA', kid: 'ed-1' })
        .setIssuer(ISSUER)
        .setAudience('ci-server')
        .setSubject(sub)
        .setIssuedAt()
        .setExpirationTime('5m')
        .sign(privateKey);
  });

  afterAll(async () => {
    for (const k of ['COMPANION_OIDC_ISSUER', 'COMPANION_OIDC_JWKS_URI', 'COMPANION_OIDC_AUDIENCE']) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('accepts the ML-DSA-65 token Portal signed', async () => {
    const ctx = await verifyBearer(`Bearer ${vector.token}`);
    expect(ctx.subject).toBe('portal-sub-1');
  });

  it('refuses an Ed25519 token, says why once, and takes it with PORTAL_ML_DSA_REQUIRED=off', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(await verifyBearer(`Bearer ${await edToken('user_ed')}`)).toEqual(ANONYMOUS);
      expect(await verifyBearer(`Bearer ${await edToken('user_ed')}`)).toEqual(ANONYMOUS);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]?.[0]).toContain('PORTAL_ML_DSA_REQUIRED=off');

      const off = await verifyBearer(`Bearer ${await edToken('user_ed')}`, { ...process.env, PORTAL_ML_DSA_REQUIRED: 'off' });
      expect(off.subject).toBe('user_ed');
    } finally {
      warn.mockRestore();
    }
  });

  it('degrades a forged ML-DSA-65 token to ANONYMOUS', async () => {
    const ctx = await verifyBearer(`Bearer ${signMlDsa(claims(), otherKey.secretKey)}`);
    expect(ctx).toEqual(ANONYMOUS);
  });
});
