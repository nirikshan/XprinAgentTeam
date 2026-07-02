import { Router } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { db, now, uid } from '../db/knex.js';
import { wrap, badRequest, unauthorized, conflict } from '../core/errors.js';
import { validate } from '../core/validate.js';
import { signAccessToken, requireAuth } from '../middleware/auth.js';
import { sha256 } from '../core/crypto.js';
import { config } from '../config.js';
import { rateLimit } from '../middleware/rateLimit.js';
import * as credits from '../engines/creditEngine.js';

export const authRouter = Router();
authRouter.use(rateLimit({ windowMs: 60_000, max: 30 }));

async function issueRefreshToken(userId) {
  const raw = crypto.randomBytes(32).toString('hex');
  await db('refresh_tokens').insert({
    id: uid(),
    user_id: userId,
    token_hash: sha256(raw),
    expires_at: new Date(Date.now() + config.refreshTokenTtlDays * 86400_000).toISOString().slice(0, 19).replace('T', ' '),
    created_at: now(),
  });
  return raw;
}

async function sessionPayload(user) {
  const memberships = await db('business_users')
    .join('businesses', 'businesses.id', 'business_users.business_id')
    .where('business_users.user_id', user.id)
    .select('businesses.id', 'businesses.name', 'businesses.slug', 'business_users.role');
  return {
    accessToken: signAccessToken(user),
    refreshToken: await issueRefreshToken(user.id),
    user: { id: user.id, email: user.email, name: user.name, isSuperAdmin: !!user.is_super_admin },
    businesses: memberships,
  };
}

/** Self-serve signup: creates the user + their business with starter credits. */
authRouter.post('/register', wrap(async (req, res) => {
  const { email, password, name, businessName } = validate(req.body, {
    email: { required: true, max: 255 },
    password: { required: true, max: 100 },
    name: { required: true, max: 255 },
    businessName: { required: true, max: 255 },
  });
  if (password.length < 8) throw badRequest('Password must be at least 8 characters');
  const existing = await db('users').where({ email: email.toLowerCase() }).first();
  if (existing) throw conflict('Email already registered');

  const userId = uid();
  await db('users').insert({
    id: userId,
    email: email.toLowerCase(),
    password_hash: await bcrypt.hash(password, 10),
    name,
    is_super_admin: false,
    status: 'active',
    created_at: now(),
  });

  const freePlan = await db('plans').where({ name: 'Free' }).first();
  const businessId = uid();
  const slugBase = businessName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'business';
  await db('businesses').insert({
    id: businessId,
    name: businessName,
    slug: `${slugBase}-${businessId.slice(0, 6)}`,
    plan_id: freePlan?.id || null,
    credit_balance: 0,
    status: 'active',
    created_at: now(),
  });
  await db('business_users').insert({
    id: uid(), business_id: businessId, user_id: userId, role: 'owner', created_at: now(),
  });
  await credits.grant({
    businessId,
    amount: freePlan?.monthly_credits || 1000,
    type: 'grant',
    meta: { reason: 'signup grant', plan: freePlan?.name || 'default' },
  });

  const user = await db('users').where({ id: userId }).first();
  res.status(201).json(await sessionPayload(user));
}));

authRouter.post('/login', wrap(async (req, res) => {
  const { email, password } = validate(req.body, {
    email: { required: true, max: 255 },
    password: { required: true, max: 100 },
  });
  const user = await db('users').where({ email: email.toLowerCase(), status: 'active' }).first();
  if (!user || !(await bcrypt.compare(password, user.password_hash))) {
    throw unauthorized('Invalid email or password');
  }
  res.json(await sessionPayload(user));
}));

/** Rotating refresh: old token is revoked, a new pair is issued. */
authRouter.post('/refresh', wrap(async (req, res) => {
  const { refreshToken } = validate(req.body, { refreshToken: { required: true, max: 200 } });
  const row = await db('refresh_tokens')
    .where({ token_hash: sha256(refreshToken) })
    .whereNull('revoked_at')
    .where('expires_at', '>', now())
    .first();
  if (!row) throw unauthorized('Invalid refresh token');
  await db('refresh_tokens').where({ id: row.id }).update({ revoked_at: now() });
  const user = await db('users').where({ id: row.user_id, status: 'active' }).first();
  if (!user) throw unauthorized('User not found');
  res.json(await sessionPayload(user));
}));

authRouter.post('/logout', requireAuth, wrap(async (req, res) => {
  await db('refresh_tokens').where({ user_id: req.user.id }).whereNull('revoked_at').update({ revoked_at: now() });
  res.json({ ok: true });
}));

authRouter.get('/me', requireAuth, wrap(async (req, res) => {
  const memberships = await db('business_users')
    .join('businesses', 'businesses.id', 'business_users.business_id')
    .where('business_users.user_id', req.user.id)
    .select('businesses.id', 'businesses.name', 'businesses.slug', 'business_users.role');
  res.json({
    user: { id: req.user.id, email: req.user.email, name: req.user.name, isSuperAdmin: !!req.user.is_super_admin },
    businesses: memberships,
  });
}));
