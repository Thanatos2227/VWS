
import { TankMeasurementMode, TankSpec, TankType } from '../types/database';

export const CUBIC_FEET_TO_LITRES = 28.317;
export const PREDEFINED_TANK_TYPES = ['OHT', 'UG', 'Sintex'] as const;

export interface TankDimensions {
  length: number;
  breadth: number;
  height: number;
}

export function calculateTankCapacityLitres(dimensions: TankDimensions): number {
  const { length, breadth, height } = dimensions;
  
  if (length <= 0 || breadth <= 0 || height <= 0) {
    return 0;
  }
  
  const cubicFeet = length * breadth * height;
  const litres = cubicFeet * CUBIC_FEET_TO_LITRES;
  
  return Math.round(litres);
}

export function formatTankDetail(tankType: TankType, dimensions: TankDimensions): string {
  const litres = calculateTankCapacityLitres(dimensions);
  const formattedLitres = new Intl.NumberFormat('en-IN').format(litres);
  return `${tankType}: ${dimensions.length} x ${dimensions.breadth} x ${dimensions.height} ft (${formattedLitres} L)`;
}

export function resolveTankMeasurementMode(
  tank: Pick<TankSpec, 'tankType' | 'measurementMode' | 'length' | 'breadth' | 'height'>
): TankMeasurementMode | null {
  if (tank.measurementMode === 'LWB' || tank.measurementMode === 'SINTEX') {
    return tank.measurementMode;
  }
  if (Number(tank.length) > 0 && Number(tank.breadth) > 0 && Number(tank.height) > 0) {
    return 'LWB';
  }
  if (String(tank.tankType || '').trim().toLowerCase() === 'sintex') {
    return 'SINTEX';
  }
  return null;
}

export function formatTankRowMeasurementLabel(
  tank: Pick<TankSpec, 'tankType' | 'measurementMode' | 'length' | 'breadth' | 'height'>
): string {
  const l = Number(tank.length) || 0;
  const b = Number(tank.breadth) || 0;
  const h = Number(tank.height) || 0;
  if (l > 0 && b > 0 && h > 0) {
    return `${l} ft × ${b} ft × ${h} ft`;
  }
  const mode = resolveTankMeasurementMode(tank);
  if (mode === 'SINTEX') {
    return 'Sintex';
  }
  return 'Optional / Not specified';
}

export function validateTankDimensions(dimensions: TankDimensions): {
  isValid: boolean;
  errors: Record<keyof TankDimensions, string | null>;
} {
  const errors: Record<keyof TankDimensions, string | null> = {
    length: null,
    breadth: null,
    height: null,
  };

  if (!Number.isFinite(dimensions.length) || dimensions.length <= 0) {
    errors.length = 'Length must be a positive number of feet.';
  }
  if (!Number.isFinite(dimensions.breadth) || dimensions.breadth <= 0) {
    errors.breadth = 'Breadth must be a positive number of feet.';
  }
  if (!Number.isFinite(dimensions.height) || dimensions.height <= 0) {
    errors.height = 'Height must be a positive number of feet.';
  }

  const isValid = !errors.length && !errors.breadth && !errors.height;
  return { isValid, errors };
}

