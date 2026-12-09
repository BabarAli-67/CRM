/** No-op legacy middleware (Auditor role removed). Kept so existing route mounts stay stable. */
export const blockReadOnlyAdmin = (req, res, next) => {
  next();
};
