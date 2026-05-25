import { S3Client, DeleteObjectCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { Readable } from "stream";

const REGION = process.env.S3_REGION!;
const BUCKET = process.env.S3_BUCKET!;

export const s3 = new S3Client({
  region: REGION,
  credentials: {
    accessKeyId: process.env.S3_ACCESS_KEY_ID!,
    secretAccessKey: process.env.S3_SECRET_ACCESS_KEY!,
  },
});

/**
 * Upload a file buffer or stream to S3.
 * Returns the S3 key (path within the bucket).
 */
export async function uploadToS3({
  key,
  body,
  contentType,
}: {
  key: string;
  body: Buffer | Readable;
  contentType: string;
}): Promise<string> {
  const upload = new Upload({
    client: s3,
    params: {
      Bucket: BUCKET,
      Key: key,
      Body: body,
      ContentType: contentType,
    },
  });
  await upload.done();
  return key;
}

/** Remove an object from the ticket-attachments bucket (best-effort compensation after a failed DB write). */
export async function deleteFromS3(key: string): Promise<void> {
  await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: key }));
}

/**
 * Generate a pre-signed GET URL valid for `expiresIn` seconds (default 1 hour).
 */
export async function getPresignedUrl(key: string, expiresIn = 3600): Promise<string> {
  const command = new GetObjectCommand({ Bucket: BUCKET, Key: key });
  return getSignedUrl(s3, command, { expiresIn });
}

/** Derive the S3 key for a ticket attachment. */
export function ticketAttachmentKey(ticketId: number, filename: string): string {
  return `uploads/${ticketId}/${filename}`;
}
