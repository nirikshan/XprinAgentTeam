import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { db } from '../db/knex.js';
import { unauthorized, forbidden } from '../core/errors.js';
import { wrap } from '../core/errors.js';

export function signAccessToken(user) {
  return jwt.sign(
    { sub: user.id, email: user.email, sa: !!user.is_super_admin },
    config.jwtSecret,
    { expiresIn: config.accessTokenTtl },
  );
}

export function verifyToken(token) {
  return jwt.verify(token, config.jwtSecret);
}

/** Authenticated routes: Bearer token → req.user */
export const requireAuth = wrap(async (req, _res, next) => {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) throw unauthorized('Missing token');
  let payload;
  try {
    payload = verifyToken(token);
  } catch {
    throw unauthorized('Invalid or expired token');
  }
  const user = await db('users').where({ id: payload.sub, status: 'active' }).first();
  if (!user) throw unauthorized('User not found');
  req.user = user;
  next();
});

export const requireSuperAdmin = (req, _res, next) => {
  if (!req.user?.is_super_admin) return next(forbidden('Super admin only'));
  next();
};

/**
 * Tenant scoping: /businesses/:businessId/** routes. Verifies membership and
 * pins req.businessId — all downstream queries must filter by it.
 */
export const requireTenant = (roles = ['owner', 'admin', 'member']) =>
  wrap(async (req, _res, next) => {
    const businessId = req.params.businessId;
    if (!businessId) throw forbidden('Missing business scope');
    if (req.user.is_super_admin) {
      req.businessId = businessId;
      req.tenantRole = 'owner';
      return next();
    }
    const membership = await db('business_users')
      .where({ business_id: businessId, user_id: req.user.id })
      .first();
    if (!membership || !roles.includes(membership.role)) throw forbidden('Not a member of this business');
    const business = await db('businesses').where({ id: businessId }).first();
    if (!business || business.status !== 'active') throw forbidden('Business unavailable');
    req.businessId = businessId;
    req.tenantRole = membership.role;
    req.business = business;
    next();
  });
