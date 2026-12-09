import multer from 'multer';
import path from 'path';

/**
 * Memory storage — PDF bytes are persisted to MongoDB GridFS in the controller
 * so reports survive restarts/redeploys (local disk alone is ephemeral).
 */
const storage = multer.memoryStorage();

const fileFilter = (req, file, cb) => {
  const ext = path.extname(file.originalname || '').toLowerCase();
  const mimeOk =
    file.mimetype === 'application/pdf' ||
    file.mimetype === 'application/x-pdf';
  if (mimeOk && ext === '.pdf') {
    return cb(null, true);
  }
  return cb(new Error('Monthly report must be a .pdf file.'), false);
};

const monthlyReportUpload = multer({
  storage,
  fileFilter,
  limits: { fileSize: 20 * 1024 * 1024 },
});

export default monthlyReportUpload;
