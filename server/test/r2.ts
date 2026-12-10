import type { R2Bucket, R2MultipartUpload, R2Object, R2ObjectBody, R2UploadedPart } from '../env';

/**
 * R2's interface in memory, for cloud save's tests (D-195). Objects and
 * multipart uploads behave as R2's do for what the Worker calls: parts are
 * joined in order on completion, and an unknown upload id throws.
 */
export type MemoryR2 = R2Bucket & { readonly objects: Map<string, { bytes: Uint8Array; type: string | undefined }>; readonly uploads: Map<string, Map<number, Uint8Array>> };

function copy(value: ArrayBuffer | Uint8Array): Uint8Array {
  return value instanceof Uint8Array ? new Uint8Array(value) : new Uint8Array(value.slice(0));
}

export function memoryR2(): MemoryR2 {
  const objects = new Map<string, { bytes: Uint8Array; type: string | undefined }>();
  const uploads = new Map<string, Map<number, Uint8Array>>();
  let next = 0;

  const upload = (key: string, uploadId: string): R2MultipartUpload => ({
    key,
    uploadId,
    uploadPart: (partNumber, value) => {
      const parts = uploads.get(uploadId);
      if (parts === undefined) return Promise.reject(new Error('No such upload'));
      parts.set(partNumber, copy(value));
      return Promise.resolve({ partNumber, etag: `etag-${uploadId}-${String(partNumber)}` });
    },
    complete: (list: R2UploadedPart[]) => {
      const parts = uploads.get(uploadId);
      if (parts === undefined) return Promise.reject(new Error('No such upload'));
      const chunks = list.map((p) => parts.get(p.partNumber) ?? new Uint8Array(0));
      const total = chunks.reduce((n, c) => n + c.byteLength, 0);
      const bytes = new Uint8Array(total);
      let at = 0;
      for (const c of chunks) { bytes.set(c, at); at += c.byteLength; }
      objects.set(key, { bytes, type: undefined });
      uploads.delete(uploadId);
      return Promise.resolve({ key, size: total });
    },
    abort: () => { uploads.delete(uploadId); return Promise.resolve(); },
  });

  return {
    objects,
    uploads,
    head: (key) => {
      const found = objects.get(key);
      return Promise.resolve(found === undefined ? null : { key, size: found.bytes.byteLength } satisfies R2Object);
    },
    get: (key) => {
      const found = objects.get(key);
      if (found === undefined) return Promise.resolve(null);
      const body: R2ObjectBody = {
        key,
        size: found.bytes.byteLength,
        body: new Blob([new Uint8Array(found.bytes)]).stream(),
        ...(found.type === undefined ? {} : { httpMetadata: { contentType: found.type } }),
      };
      return Promise.resolve(body);
    },
    put: (key, value, options) => {
      objects.set(key, { bytes: copy(value), type: options?.httpMetadata?.contentType });
      return Promise.resolve({ key, size: copy(value).byteLength });
    },
    delete: (keys) => {
      for (const key of Array.isArray(keys) ? keys : [keys]) objects.delete(key);
      return Promise.resolve();
    },
    createMultipartUpload: (key) => {
      next += 1;
      const id = `upload-${String(next)}`;
      uploads.set(id, new Map());
      return Promise.resolve(upload(key, id));
    },
    resumeMultipartUpload: (key, uploadId) => upload(key, uploadId),
  };
}
