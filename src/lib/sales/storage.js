import 'server-only';
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { getCommunicationsRecordingClient } from '@/lib/communications/recordings';
export { toWebReadableStream } from '@/lib/communications/recordings';

export const getSalesRecordingClient = getCommunicationsRecordingClient;
export function getSalesRecordingBucketName() {
  const bucket = String(process.env.SALES_RECORDINGS_BUCKET || '').trim();
  if (!bucket) throw new Error('Private sales recording storage is not configured.');
  // Never silently store private sales evidence in the shared public media bucket.
  if ([process.env.R2_BUCKET, process.env.COMMUNICATIONS_RECORDINGS_BUCKET].filter(Boolean).includes(bucket)) {
    throw new Error('Sales recordings require a separate private bucket.');
  }
  return bucket;
}
function input(key) {
  if (typeof key !== 'string' || !key.startsWith('audio/sales/') || key.includes('\\') || key.includes('\0') || key.split('/').some(part => !part || part === '.' || part === '..')) throw new Error('Invalid sales recording key.');
  return { Bucket: getSalesRecordingBucketName(), Key: key };
}
export function createSalesRecordingUploadUrl(key, { contentType, expiresIn = 300 } = {}) {
  return getSignedUrl(getSalesRecordingClient(), new PutObjectCommand({ ...input(key), ContentType: contentType }), { expiresIn: Math.max(60, Math.min(300, expiresIn)) });
}
export function createSalesRecordingPlaybackUrl(key) {
  return getSignedUrl(getSalesRecordingClient(), new GetObjectCommand({ ...input(key), ResponseContentDisposition: 'inline' }), { expiresIn: 300 });
}
export function headSalesRecordingObject(key) { const params = input(key); return getSalesRecordingClient().send(new HeadObjectCommand(params)); }
export function fetchSalesRecordingObject(key) { const params = input(key); return getSalesRecordingClient().send(new GetObjectCommand(params)); }
export function deleteSalesRecordingObject(key) { const params = input(key); return getSalesRecordingClient().send(new DeleteObjectCommand(params)); }
