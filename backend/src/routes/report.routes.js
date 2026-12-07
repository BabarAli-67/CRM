import { Router } from 'express';
import { protect, restrictTo } from '../middlewares/auth.middleware.js';
import { blockReadOnlyAdmin } from '../middlewares/permission.middleware.js';
import {
  getMonthlyReport,
  getSalesDepartmentReport,
  setSalesTarget,
  getCstDepartmentReport,
  getTechDepartmentReport,
} from '../controllers/report.controller.js';
import { getPerformanceReport } from '../controllers/performance.controller.js';

const router = Router();

router.use(protect);

router.get(
  '/monthly',
  restrictTo('super_admin', 'admin'),
  blockReadOnlyAdmin,
  getMonthlyReport
);

router.get(
  '/sales-department',
  restrictTo('super_admin', 'admin'),
  blockReadOnlyAdmin,
  getSalesDepartmentReport
);

router.get(
  '/performance',
  restrictTo('super_admin', 'admin'),
  blockReadOnlyAdmin,
  getPerformanceReport
);

router.put(
  '/sales-targets/:userId',
  restrictTo('super_admin'),
  blockReadOnlyAdmin,
  setSalesTarget
);

router.get(
  '/cst-department',
  restrictTo('super_admin', 'admin'),
  blockReadOnlyAdmin,
  getCstDepartmentReport
);

router.get(
  '/tech-department',
  restrictTo('super_admin', 'admin'),
  blockReadOnlyAdmin,
  getTechDepartmentReport
);

export default router;
