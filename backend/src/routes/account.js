import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();
router.use(requireAuth);

router.patch('/username', async (req, res, next) => {
  try {
    const { username } = z
      .object({ username: z.string().trim().min(3).max(50).transform((v) => v.toLowerCase()) })
      .parse(req.body);
    const { rows } = await pool.query(
      `UPDATE users SET username = $1 WHERE id = $2 RETURNING id, username`,
      [username, req.userId]
    );
    return res.json({ user: rows[0] });
  } catch (err) {
    return next(err);
  }
});

router.patch('/password', async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = z
      .object({ currentPassword: z.string().min(1), newPassword: z.string().min(4).max(50) })
      .parse(req.body);

    const { rows } = await pool.query(`SELECT password_hash FROM users WHERE id = $1`, [req.userId]);
    if (!rows[0] || !(await bcrypt.compare(currentPassword, rows[0].password_hash))) {
      return res.status(401).json({ error: 'Senha atual incorreta.' });
    }

    const hash = await bcrypt.hash(newPassword, 12);
    await pool.query(`UPDATE users SET password_hash = $1 WHERE id = $2`, [hash, req.userId]);
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

router.post('/feedback', async (req, res, next) => {
  try {
    const { message } = z.object({ message: z.string().trim().min(1).max(2000) }).parse(req.body);
    const { rows } = await pool.query(
      `INSERT INTO feedbacks (user_id, message) VALUES ($1, $2) RETURNING id, message, created_at`,
      [req.userId, message]
    );
    return res.status(201).json({ feedback: rows[0] });
  } catch (err) {
    return next(err);
  }
});

router.get('/feedback', async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, message, created_at FROM feedbacks WHERE user_id = $1 ORDER BY created_at DESC LIMIT 3`,
      [req.userId]
    );
    return res.json({ feedbacks: rows });
  } catch (err) {
    return next(err);
  }
});

router.delete('/wipe', async (req, res, next) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`DELETE FROM study_notes WHERE user_id = $1`, [req.userId]);
    await client.query(`DELETE FROM exams WHERE user_id = $1`, [req.userId]);
    await client.query(
      `UPDATE users SET streak_days = 0, best_streak = 0, last_study_date = NULL WHERE id = $1`,
      [req.userId]
    );
    await client.query('COMMIT');
    return res.json({ ok: true });
  } catch (err) {
    await client.query('ROLLBACK');
    return next(err);
  } finally {
    client.release();
  }
});

export default router;
