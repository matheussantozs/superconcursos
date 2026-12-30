import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';

export function signAccessToken(userId) {
  return jwt.sign({ sub: userId, type: 'access' }, env.jwtAccessSecret, {
    expiresIn: env.accessTokenTtl,
  });
}

export function signRefreshToken(userId, jti) {
  return jwt.sign({ sub: userId, jti, type: 'refresh' }, env.jwtRefreshSecret, {
    expiresIn: `${env.refreshTokenDays}d`,
  });
}

export function verifyAccessToken(token) {
  const payload = jwt.verify(token, env.jwtAccessSecret);
  if (payload?.type !== 'access' || !payload?.sub) {
    throw new Error('Token inválido');
  }
  return payload;
}

export function verifyRefreshToken(token) {
  const payload = jwt.verify(token, env.jwtRefreshSecret);
  if (payload?.type !== 'refresh' || !payload?.sub || !payload?.jti) {
    throw new Error('Refresh token inválido');
  }
  return payload;
}

export function hashToken(rawToken) {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function refreshCookieOptions() {
  return {
    httpOnly: true,
    secure: env.isProd,
    sameSite: 'strict',
    path: '/api/auth',
    maxAge: env.refreshTokenDays * 24 * 60 * 60 * 1000,
  };
}
