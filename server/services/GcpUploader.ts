import { Storage, type Bucket, type SaveOptions } from '@google-cloud/storage';
import { Readable } from 'stream';
import path from 'path';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface UploadMetadata {
  city: string;
  source: string;
  [key: string]: string; // allow additional custom fields
}

export interface UploadOptions {
  /** GCS destination path, e.g. 'plans/102-0055277.pdf' */
  destination: string;
  metadata: UploadMetadata;
  contentType?: string;
}

export interface UploadResult {
  success: true;
  gcsUri: string;
  objectName: string;
  sizeBytes: number;
  durationMs: number;
}

export interface UploadError {
  success: false;
  destination: string;
  error: string;
  durationMs: number;
}

export type UploadOutcome = UploadResult | UploadError;

// ─── GcpUploader Class ────────────────────────────────────────────────────────

export class GcpUploader {
  private readonly bucket: Bucket;
  private readonly bucketName: string;

  constructor(bucketName: string, keyFilename?: string, projectId?: string) {
    this.bucketName = bucketName;
    const storage = new Storage({
      ...(keyFilename && { keyFilename }),
      ...(projectId && { projectId }),
    });
    this.bucket = storage.bucket(bucketName);
  }

  /**
   * Upload a Buffer or Readable stream to GCS.
   *
   * Compatible with direct file reads AND future web-scraper streams
   * (e.g. piping a fetch response body straight to GCS).
   */
  async uploadFile(
    input: Buffer | Readable,
    options: UploadOptions,
  ): Promise<UploadOutcome> {
    const start = Date.now();
    const { destination, metadata, contentType = 'application/pdf' } = options;

    try {
      const blob = this.bucket.file(destination);

      const saveOptions: SaveOptions = {
        contentType,
        resumable: false,
        metadata: {
          // GCS custom metadata must be string values
          metadata: Object.fromEntries(
            Object.entries(metadata).map(([k, v]) => [k, String(v)]),
          ),
        },
      };

      if (Buffer.isBuffer(input)) {
        await blob.save(input, saveOptions);
      } else {
        // Stream path — pipe into GCS write stream
        await new Promise<void>((resolve, reject) => {
          const writeStream = blob.createWriteStream({
            contentType,
            resumable: false,
            metadata: saveOptions.metadata,
          });
          input.pipe(writeStream);
          writeStream.on('finish', resolve);
          writeStream.on('error', reject);
          input.on('error', reject);
        });
      }

      const [meta] = await blob.getMetadata();
      const sizeBytes = Number(meta.size ?? 0);
      const gcsUri = `gs://${this.bucketName}/${destination}`;

      console.log(
        `  ✅ Uploaded: ${destination} (${(sizeBytes / 1024).toFixed(1)} KB) [${Date.now() - start} ms]`,
      );

      return { success: true, gcsUri, objectName: destination, sizeBytes, durationMs: Date.now() - start };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      console.error(`  ❌ Failed:   ${destination} — ${error}`);
      return { success: false, destination, error, durationMs: Date.now() - start };
    }
  }

  /**
   * Check whether a file already exists in the bucket (for idempotent re-runs).
   */
  async exists(destination: string): Promise<boolean> {
    const [exists] = await this.bucket.file(destination).exists();
    return exists;
  }

  /** Sanitise a filename into a safe GCS object name */
  static toObjectName(filename: string, prefix = 'plans'): string {
    const basename = path.basename(filename);
    return `${prefix}/${basename}`;
  }
}
