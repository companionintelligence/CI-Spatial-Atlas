/**
 * The S3-compatible `ObjectStore` for the Node API (index.ts): the `storage` service
 * in the Compose stack, or any S3 endpoint an operator names with S3_ENDPOINT.
 *
 * Kept out of object-store.ts so that importing that file's pure helpers does
 * not load the S3 client. The Cloudflare Worker (worker.ts) uses those helpers
 * and stores media in R2 (object-store-r2.ts), so it never loads this module.
 *
 * This uses the AWS SDK rather than the MinIO JavaScript client. The MinIO
 * client brought query-string 7, stream-json 1 and decode-uri-component 0.2 into
 * the image, and no release on those lines is patched (npm audit, 2026-11-22).
 */

import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  paginateListObjectsV2,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import type { Readable } from 'node:stream';

import {
  NO_SUCH_RANGE,
  normaliseContentType,
  objectStoreConfigFromEnv,
  parseEndpoint,
  type ObjectStore,
  type ObjectStoreConfig,
} from './object-store.js';

/** An S3-backed store, or null when the environment has not configured one. */
export function objectStoreFromEnv(env: NodeJS.ProcessEnv = process.env): ObjectStore | null {
  const result = objectStoreConfigFromEnv(env);
  return result.configured ? s3ObjectStore(result.config) : null;
}

export function s3ObjectStore(config: ObjectStoreConfig): ObjectStore {
  const { endPoint, port, useSSL } = parseEndpoint(config.endpoint);
  const client = new S3Client({
    endpoint: `${useSSL ? 'https' : 'http'}://${endPoint}:${port}`,
    region: config.region ?? 'us-east-1',
    // Most self-hosted S3 stores address the bucket in the path.
    forcePathStyle: true,
    credentials: { accessKeyId: config.accessKey, secretAccessKey: config.secretKey },
    // Send and check checksums only where an operation requires them. Newer SDK
    // releases add checksum trailers by default, and not every S3-compatible
    // store accepts them.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });

  return {
    describe: () => `S3 bucket "${config.bucket}" at ${config.endpoint}`,
    async put(key, body, contentType) {
      // The length is passed explicitly. With an unknown size the upload can
      // become multipart, and a failure part-way through leaves an incomplete
      // upload occupying the bucket until a lifecycle rule reaps it; a single
      // sized PUT either lands or does not.
      const upload = () =>
        client.send(
          new PutObjectCommand({
            Bucket: config.bucket,
            Key: key,
            Body: body,
            ContentLength: body.length,
            ContentType: contentType,
          }),
        );
      try {
        await upload();
      } catch (err) {
        // A store that has just been started has no buckets.
        if (!isMissingBucket(err)) throw err;
        await client.send(new CreateBucketCommand({ Bucket: config.bucket }));
        await upload();
      }
    },
    async get(key, range) {
      let res;
      try {
        res = await client.send(new GetObjectCommand({ Bucket: config.bucket, Key: key, Range: range }));
      } catch (err) {
        if (isNotFound(err)) return null;
        if (range && (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 416) return NO_SUCH_RANGE;
        throw err;
      }
      if (!res.Body || res.ContentLength === undefined) {
        throw new Error(`S3 returned no body or length for ${config.bucket}/${key}`);
      }
      return {
        stream: res.Body as Readable,
        size: res.ContentLength,
        // Trust what we recorded at upload time; fall back to a type no browser
        // will ever render as a document rather than guessing from the key.
        contentType: normaliseContentType(res.ContentType) ?? 'application/octet-stream',
        contentRange: res.ContentRange,
      };
    },
    async list(prefix) {
      const keys: string[] = [];
      try {
        for await (const page of paginateListObjectsV2({ client }, { Bucket: config.bucket, Prefix: prefix })) {
          for (const { Key } of page.Contents ?? []) if (Key) keys.push(Key);
        }
      } catch (err) {
        if (!isMissingBucket(err)) throw err;
      }
      return keys;
    },
    async delete(keys) {
      // One request each. Deleting many at once needs a checksum header that not
      // every S3-compatible store accepts.
      for (const Key of keys) {
        try {
          await client.send(new DeleteObjectCommand({ Bucket: config.bucket, Key }));
        } catch (err) {
          if (!isNotFound(err)) throw err;
        }
      }
    },
  };
}

function isMissingBucket(err: unknown): boolean {
  return (err as { name?: string } | null)?.name === 'NoSuchBucket';
}

/** A missing object is `NoSuchKey` (GET) or `NotFound` (HEAD), a 404: a normal
 *  answer for a stale URL, not an outage, so it must not become a 500. */
function isNotFound(err: unknown): boolean {
  const e = err as { name?: string; Code?: string; $metadata?: { httpStatusCode?: number } } | null;
  return (
    e?.name === 'NoSuchKey' ||
    e?.name === 'NotFound' ||
    e?.Code === 'NoSuchKey' ||
    e?.$metadata?.httpStatusCode === 404
  );
}
