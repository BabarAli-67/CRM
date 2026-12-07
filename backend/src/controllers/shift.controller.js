import asyncHandler from '../utils/asyncHandler.util.js';
import { ApiError } from '../utils/apiError.util.js';
import { ApiResponse } from '../utils/apiResponse.util.js';
import {
  getOrCreateShiftSettings,
  toShiftSettingsPayload,
  updateDepartmentShiftSettings,
} from '../services/shift.service.js';

export const getShift = asyncHandler(async (req, res) => {
  const settings = await getOrCreateShiftSettings();

  res.status(200).json(
    new ApiResponse(
      200,
      {
        settings: toShiftSettingsPayload(settings),
        serverTime: new Date(),
      },
      'Shift settings retrieved'
    )
  );
});

export const updateShift = asyncHandler(async (req, res) => {
  const { department, startTime, endTime, weekendDays } = req.body;
  const dept = String(department || 'sales').trim().toLowerCase();

  if (dept !== 'sales' && dept !== 'tech') {
    throw new ApiError(400, "department must be 'sales' or 'tech'");
  }

  const settings = await updateDepartmentShiftSettings({
    department: dept,
    startTime,
    endTime,
    weekendDays,
    updatedById: req.user._id,
  });

  res.status(200).json(
    new ApiResponse(
      200,
      { settings: toShiftSettingsPayload(settings) },
      `${dept === 'tech' ? 'Tech' : 'Sales'} shift settings updated successfully`
    )
  );
});
