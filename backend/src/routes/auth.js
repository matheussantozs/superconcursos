import crypto from 'crypto';
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { pool } from '../db/pool.js';
import { env } from '../config/env.js';
import { requireAuth } from '../middleware/auth.js';
import {
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
  hashToken,
  refreshCookieOptions,
} from '../utils/tokens.js';

const router = Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Muitas tentativas. Tente novamente em alguns minutos.' },
});

const credentialsSchema = z.object({
  username: z.string().trim().min(3).max(50).transform((v) => v.toLowerCase()),
  password: z.string().min(4).max(50),
});

async function issueSession(res, userId) {
  const jti = crypto.randomUUID();
  const accessToken = signAccessToken(userId);
  const refreshToken = signRefreshToken(userId, jti);
  const expiresAt = new Date(Date.now() + env.refreshTokenDays * 24 * 60 * 60 * 1000);

  await pool.query(
    `INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)`,
    [userId, hashToken(refreshToken), expiresAt]
  );

  res.cookie('cf_refresh', refreshToken, refreshCookieOptions());
  return accessToken;
}

router.post('/register', authLimiter, async (req, res, next) => {
  try {
    const { username, password } = credentialsSchema.parse(req.body);
    const passwordHash = await bcrypt.hash(password, 12);

    const { rows } = await pool.query(
      `INSERT INTO users (username, password_hash)
       VALUES ($1, $2)
       RETURNING id, username, streak_days, best_streak, last_study_date`,
      [username, passwordHash]
    );

    const user = rows[0];
    const accessToken = await issueSession(res, user.id);

    return res.status(201).json({
      accessToken,
      user: {
        id: user.id,
        username: user.username,
        streakDays: user.streak_days,
        bestStreak: user.best_streak,
        lastStudyDate: user.last_study_date,
      },
    });
  } catch (err) {
    return next(err);
  }
});

router.post('/login', authLimiter, async (req, res, next) => {
  try {
    const { username, password } = credentialsSchema.parse(req.body);

    const { rows } = await pool.query(
      `SELECT id, username, password_hash, streak_days, best_streak, last_study_date
       FROM users WHERE username = $1`,
      [username]
    );

    const user = rows[0];
    const valid = user ? await bcrypt.compare(password, user.password_hash) : false;
    if (!user || !valid) {
      return res.status(401).json({ error: 'Usuário ou senha inválidos.' });
    }

    const accessToken = await issueSession(res, user.id);

    return res.json({
      accessToken,
      user: {
        id: user.id,
        username: user.username,
        streakDays: user.streak_days,
        bestStreak: user.best_streak,
        lastStudyDate: user.last_study_date,
      },
    });
  } catch (err) {
    return next(err);
  }
});

router.post('/refresh', async (req, res) => {
  const rawToken = req.cookies?.cf_refresh;
  if (!rawToken) {
    return res.status(401).json({ error: 'Refresh token ausente.' });
  }

  try {
    const payload = verifyRefreshToken(rawToken);
    const tokenHash = hashToken(rawToken);

    const { rows } = await pool.query(
      `SELECT id, user_id, expires_at, revoked_at
       FROM refresh_tokens
       WHERE token_hash = $1`,
      [tokenHash]
    );

    const record = rows[0];
    if (!record || record.revoked_at || new Date(record.expires_at) <= new Date()) {
      return res.status(401).json({ error: 'Refresh token inválido ou expirado.' });
    }

    // Rotação de refresh token
    await pool.query(`UPDATE refresh_tokens SET revoked_at = NOW() WHERE id = $1`, [record.id]);

    const accessToken = await issueSession(res, payload.sub);
    return res.json({ accessToken });
  } catch {
    return res.status(401).json({ error: 'Refresh token inválido.' });
  }
});

router.post('/logout', async (req, res) => {
  const rawToken = req.cookies?.cf_refresh;
  if (rawToken) {
    await pool.query(
      `UPDATE refresh_tokens SET revoked_at = NOW() WHERE token_hash = $1`,
      [hashToken(rawToken)]
    ).catch(() => {});
  }
  res.clearCookie('cf_refresh', { path: '/api/auth' });
  return res.json({ ok: true });
});

router.get('/me', requireAuth, async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, username, streak_days, best_streak, last_study_date
       FROM users WHERE id = $1`,
      [req.userId]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Usuário não encontrado.' });
    const u = rows[0];
    return res.json({
      user: {
        id: u.id,
        username: u.username,
        streakDays: u.streak_days,
        bestStreak: u.best_streak,
        lastStudyDate: u.last_study_date,
      },
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
