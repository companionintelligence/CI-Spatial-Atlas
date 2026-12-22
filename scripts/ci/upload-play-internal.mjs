#!/usr/bin/env node
// Uploads a signed app bundle to Google Play's internal testing track, and nowhere else.
//
//   PLAY_SERVICE_ACCOUNT_JSON=... node scripts/ci/upload-play-internal.mjs <app.aab>
//
// PLAY_RELEASE_STATUS: draft (default; roll it out in Play Console) or completed (testers get it).
// The app must already exist in Play Console, and its first bundle is uploaded there by hand. The
// edit is committed with ERROR_IF_IN_REVIEW, so a release that is already in review is left alone
// and the upload fails instead.
import { createSign } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export const PACKAGE = 'com.companionintelligence.atlas';
const TRACK = 'internal';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/androidpublisher';
const API = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${PACKAGE}`;
const UPLOAD = `https://androidpublisher.googleapis.com/upload/androidpublisher/v3/applications/${PACKAGE}`;
const STATUSES = ['draft', 'completed'];

const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** The signed JWT of Google's service account (JWT bearer) grant. */
export function jwtAssertion({ client_email: issuer, private_key: key }, now = Math.floor(Date.now() / 1000)) {
  const claims = { iss: issuer, scope: SCOPE, aud: TOKEN_URL, iat: now, exp: now + 3600 };
  const unsigned = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode(claims)}`;
  return `${unsigned}.${createSign('RSA-SHA256').update(unsigned).sign(key, 'base64url')}`;
}

export function parseServiceAccount(text) {
  let account;
  try {
    account = JSON.parse(text ?? '');
  } catch {
    // JSON.parse quotes its input in the message, which would put key material in the log.
    throw new Error('PLAY_SERVICE_ACCOUNT_JSON is missing or is not valid JSON');
  }
  if (!account?.client_email || !account?.private_key) {
    throw new Error('PLAY_SERVICE_ACCOUNT_JSON is not a service account key: it needs client_email and private_key');
  }
  return account;
}

export async function uploadToInternalTrack({ account, bundle, status = 'draft', fetch = globalThis.fetch, log = console.log }) {
  if (!STATUSES.includes(status)) throw new Error(`the release status must be ${STATUSES.join(' or ')}, not "${status}"`);

  const call = async (step, url, init) => {
    const response = await fetch(url, init);
    const text = await response.text();
    if (!response.ok) throw new Error(`${step} failed with HTTP ${response.status}: ${text}`);
    return text ? JSON.parse(text) : {};
  };

  const { access_token: token } = await call('Signing in with the service account', TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwtAssertion(account),
    }).toString(),
  });
  log(`::add-mask::${token}`);
  const auth = { Authorization: `Bearer ${token}` };
  const { id } = await call('Opening a Play edit', `${API}/edits`, { method: 'POST', headers: auth });
  try {
    const { versionCode } = await call('Uploading the app bundle', `${UPLOAD}/edits/${id}/bundles?uploadType=media`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/octet-stream' },
      body: bundle,
    });
    await call(`Assigning version code ${versionCode} to ${TRACK} testing`, `${API}/edits/${id}/tracks/${TRACK}`, {
      method: 'PUT',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ track: TRACK, releases: [{ status, versionCodes: [String(versionCode)] }] }),
    });
    await call('Committing the edit', `${API}/edits/${id}:commit?changesInReviewBehavior=ERROR_IF_IN_REVIEW`, {
      method: 'POST',
      headers: auth,
    });
    log(`Version code ${versionCode} is on the ${TRACK} testing track as a ${status} release.`);
    return versionCode;
  } catch (error) {
    // An uncommitted edit changes nothing; deleting it just tidies up.
    await fetch(`${API}/edits/${id}`, { method: 'DELETE', headers: auth }).catch(() => {});
    throw error;
  }
}

// The real path, because Node resolves links in this module's own address but not in argv.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const file = process.argv[2];
  try {
    if (!file) throw new Error('usage: node scripts/ci/upload-play-internal.mjs <app.aab>');
    const account = parseServiceAccount(process.env.PLAY_SERVICE_ACCOUNT_JSON);
    delete process.env.PLAY_SERVICE_ACCOUNT_JSON;
    // The account's address names its Google Cloud project: keep it out of public logs.
    console.log(`::add-mask::${account.client_email}`);
    await uploadToInternalTrack({
      account,
      bundle: await readFile(file),
      status: process.env.PLAY_RELEASE_STATUS || 'draft',
    });
  } catch (error) {
    console.error(`::error title=Google Play upload::${error.message}`);
    process.exitCode = 1;
  }
}
