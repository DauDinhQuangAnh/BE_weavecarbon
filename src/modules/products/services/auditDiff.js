'use strict';

// Fields shown in the audit trail's Before / After columns for a product update.
const TRACKED_FIELDS = [
  ['productName', 'Tên'],
  ['productCode', 'Mã'],
  ['status', 'Trạng thái'],
  ['quantity', 'Số lượng'],
  ['weightPerUnit', 'Khối lượng/sp (g)'],
  ['destinationMarket', 'Thị trường'],
  ['estimatedTotalDistance', 'Tổng quãng đường (km)'],
  ['transportLegCount', 'Số chặng vận chuyển'],
  ['co2ePerUnit', 'CO₂e/sp (kg)']
];

const MAX_TEXT = 500;

function pick(product) {
  if (!product || typeof product !== 'object') return null;
  const total = Number(product.carbonResults?.perProduct?.total);
  return {
    productName: product.productName,
    productCode: product.productCode,
    status: product.status,
    quantity: product.quantity,
    weightPerUnit: product.weightPerUnit,
    destinationMarket: product.destinationMarket,
    estimatedTotalDistance: product.estimatedTotalDistance,
    transportLegCount: Array.isArray(product.transportLegs) ? product.transportLegs.length : undefined,
    co2ePerUnit: Number.isFinite(total) ? Number(total.toFixed(4)) : undefined
  };
}

function format(value) {
  if (value === undefined || value === null || value === '') return '—';
  if (typeof value === 'number') return String(Number(value.toFixed(4)));
  if (typeof value === 'object') return JSON.stringify(value).slice(0, 80);
  return String(value).slice(0, 80);
}

/**
 * Before/after text for the audit trail. Lists only fields that changed; when
 * none of the tracked fields changed, says so instead of repeating the id.
 */
function summarizeProductChange(before, after) {
  const a = pick(before);
  const b = pick(after);
  if (!a || !b) return { oldValue: null, newValue: null, changedFields: [] };
  const changed = TRACKED_FIELDS.filter(([key]) => format(a[key]) !== format(b[key]));
  if (!changed.length) {
    const note = 'Không đổi các trường chính (tên, mã, trạng thái, số lượng, vận chuyển, CO₂e)';
    return { oldValue: note, newValue: note, changedFields: [] };
  }
  const join = (src) => changed.map(([key, label]) => `${label}: ${format(src[key])}`).join('; ').slice(0, MAX_TEXT);
  return { oldValue: join(a), newValue: join(b), changedFields: changed.map(([key]) => key) };
}

module.exports = { summarizeProductChange };
