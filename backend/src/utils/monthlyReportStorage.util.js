import mongoose from 'mongoose';
import { GridFSBucket, ObjectId } from 'mongodb';

/** Persistent PDF store — survives app restarts/redeploys (MongoDB-backed). */
export const MONTHLY_REPORT_BUCKET = 'monthly_report_files';

const MISSING_DISK_MESSAGE =
  'This monthly report PDF is no longer available on server storage. It was saved only on temporary local disk and is missing after a restart or redeploy. Please ask Tech to re-upload the report.';

export const monthlyReportMissingMessage = () => MISSING_DISK_MESSAGE;

const toObjectId = (value) => {
  if (!value) return null;
  if (value instanceof ObjectId) return value;
  const raw = String(value);
  if (!ObjectId.isValid(raw)) return null;
  return new ObjectId(raw);
};

export const getMonthlyReportBucket = () => {
  if (!mongoose.connection?.db) {
    throw new Error('MongoDB is not connected');
  }
  return new GridFSBucket(mongoose.connection.db, {
    bucketName: MONTHLY_REPORT_BUCKET,
  });
};

/**
 * Persist a PDF buffer in GridFS. Returns the file ObjectId as a string.
 */
export const uploadMonthlyReportToGridFs = ({
  buffer,
  filename,
  contentType = 'application/pdf',
  metadata = {},
}) =>
  new Promise((resolve, reject) => {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      reject(new Error('PDF buffer is empty'));
      return;
    }
    const bucket = getMonthlyReportBucket();
    const uploadStream = bucket.openUploadStream(filename, {
      contentType,
      metadata,
    });
    uploadStream.on('error', reject);
    uploadStream.on('finish', () => {
      resolve(String(uploadStream.id));
    });
    uploadStream.end(buffer);
  });

export const findMonthlyReportGridFile = async (fileId) => {
  const id = toObjectId(fileId);
  if (!id) return null;
  const bucket = getMonthlyReportBucket();
  const files = await bucket.find({ _id: id }).limit(1).toArray();
  return files[0] || null;
};

export const openMonthlyReportGridStream = (fileId) => {
  const id = toObjectId(fileId);
  if (!id) {
    throw new Error('Invalid GridFS file id');
  }
  return getMonthlyReportBucket().openDownloadStream(id);
};

/**
 * Strip heavy/binary fields from lead monthlyReports before JSON responses.
 * Mutates and returns the same lead-like object for convenience.
 */
export const stripMonthlyReportBinaries = (leadLike) => {
  if (!leadLike?.handover || !Array.isArray(leadLike.handover.monthlyReports)) {
    return leadLike;
  }
  leadLike.handover.monthlyReports = leadLike.handover.monthlyReports.map(
    (row) => {
      const copy =
        row && typeof row.toObject === 'function' ? row.toObject() : { ...row };
      const hasPersistentFile = Boolean(
        copy.gridFsFileId ||
          (typeof copy.contentBase64 === 'string' &&
            copy.contentBase64.trim())
      );
      delete copy.contentBase64;
      copy.hasPersistentFile = hasPersistentFile;
      return copy;
    }
  );
  return leadLike;
};
