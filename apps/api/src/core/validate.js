import { badRequest } from './errors.js';

/**
 * Tiny declarative validator — enough for this API without pulling a schema
 * library. spec: { field: { required, type: 'string'|'number'|'boolean'|'array'|'object', max } }
 */
export function validate(body, spec) {
  const out = {};
  for (const [field, rule] of Object.entries(spec)) {
    let v = body?.[field];
    if (v === undefined || v === null || v === '') {
      if (rule.required) throw badRequest(`Missing field: ${field}`);
      if (rule.default !== undefined) out[field] = rule.default;
      continue;
    }
    if (rule.type === 'number') {
      v = Number(v);
      if (Number.isNaN(v)) throw badRequest(`${field} must be a number`);
    } else if (rule.type === 'boolean') {
      v = Boolean(v);
    } else if (rule.type === 'array') {
      if (!Array.isArray(v)) throw badRequest(`${field} must be an array`);
    } else if (rule.type === 'object') {
      if (typeof v !== 'object') throw badRequest(`${field} must be an object`);
    } else {
      v = String(v);
      if (rule.max && v.length > rule.max) throw badRequest(`${field} too long (max ${rule.max})`);
    }
    out[field] = v;
  }
  return out;
}

export const parseJson = (s, fallback = null) => {
  if (s == null) return fallback;
  if (typeof s === 'object') return s;
  try { return JSON.parse(s); } catch { return fallback; }
};
