import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();
router.use(requireAuth);

const examCreateSchema = z.object({
  title: z.string().trim().min(1).max(120),
  examDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

const examUpdateSchema = z.object({
  title: z.string().trim().min(1).max(120),
});

const subjectCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
});

const topicCreateSchema = z.object({
  title: z.string().trim().min(1).max(180),
});

router.get('/', async (req, res, next) => {
  try {
    const [examsRes, subjectsRes, topicsRes] = await Promise.all([
      pool.query(
        `SELECT id, title, exam_date FROM exams WHERE user_id = $1 ORDER BY exam_date ASC`,
        [req.userId]
      ),
      pool.query(
        `SELECT s.id, s.exam_id, s.name
         FROM subjects s JOIN exams e ON e.id = s.exam_id
         WHERE e.user_id = $1 ORDER BY s.created_at ASC`,
        [req.userId]
      ),
      pool.query(
        `SELECT t.id, t.subject_id, t.title, t.studied
         FROM topics t
         JOIN subjects s ON s.id = t.subject_id
         JOIN exams e ON e.id = s.exam_id
         WHERE e.user_id = $1 ORDER BY t.created_at ASC`,
        [req.userId]
      ),
    ]);

    return res.json({
      exams: examsRes.rows.map((e) => ({ id: e.id, title: e.title, examDate: e.exam_date.toISOString().slice(0, 10) })),
      subjects: subjectsRes.rows.map((s) => ({ id: s.id, examId: s.exam_id, name: s.name })),
      topics: topicsRes.rows.map((t) => ({ id: t.id, subjectId: t.subject_id, title: t.title, studied: t.studied })),
    });
  } catch (err) {
    return next(err);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const { title, examDate } = examCreateSchema.parse(req.body);
    const { rows } = await pool.query(
      `INSERT INTO exams (user_id, title, exam_date) VALUES ($1, $2, $3) RETURNING id, title, exam_date`,
      [req.userId, title, examDate]
    );
    const e = rows[0];
    return res.status(201).json({ id: e.id, title: e.title, examDate: e.exam_date.toISOString().slice(0, 10) });
  } catch (err) {
    return next(err);
  }
});

router.patch('/:examId', async (req, res, next) => {
  try {
    const { title } = examUpdateSchema.parse(req.body);
    const { rows } = await pool.query(
      `UPDATE exams SET title = $1 WHERE id = $2 AND user_id = $3 RETURNING id, title, exam_date`,
      [title, req.params.examId, req.userId]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Concurso não encontrado.' });
    const e = rows[0];
    return res.json({ id: e.id, title: e.title, examDate: e.exam_date.toISOString().slice(0, 10) });
  } catch (err) {
    return next(err);
  }
});

router.delete('/:examId', async (req, res, next) => {
  try {
    const { rowCount } = await pool.query(
      `DELETE FROM exams WHERE id = $1 AND user_id = $2`,
      [req.params.examId, req.userId]
    );
    if (!rowCount) return res.status(404).json({ error: 'Concurso não encontrado.' });
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

router.post('/:examId/subjects', async (req, res, next) => {
  try {
    const { name } = subjectCreateSchema.parse(req.body);
    const own = await pool.query(`SELECT id FROM exams WHERE id = $1 AND user_id = $2`, [req.params.examId, req.userId]);
    if (!own.rows[0]) return res.status(404).json({ error: 'Concurso não encontrado.' });

    const { rows } = await pool.query(
      `INSERT INTO subjects (exam_id, name) VALUES ($1, $2) RETURNING id, exam_id, name`,
      [req.params.examId, name]
    );
    const s = rows[0];
    return res.status(201).json({ id: s.id, examId: s.exam_id, name: s.name });
  } catch (err) {
    return next(err);
  }
});

router.post('/subjects/:subjectId/topics', async (req, res, next) => {
  try {
    const { title } = topicCreateSchema.parse(req.body);
    const own = await pool.query(
      `SELECT s.id FROM subjects s JOIN exams e ON e.id = s.exam_id WHERE s.id = $1 AND e.user_id = $2`,
      [req.params.subjectId, req.userId]
    );
    if (!own.rows[0]) return res.status(404).json({ error: 'Matéria não encontrada.' });

    const { rows } = await pool.query(
      `INSERT INTO topics (subject_id, title) VALUES ($1, $2) RETURNING id, subject_id, title, studied`,
      [req.params.subjectId, title]
    );
    const t = rows[0];
    return res.status(201).json({ id: t.id, subjectId: t.subject_id, title: t.title, studied: t.studied });
  } catch (err) {
    return next(err);
  }
});

router.patch('/topics/:topicId/toggle', async (req, res, next) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const own = await client.query(
      `SELECT t.id, t.studied
       FROM topics t
       JOIN subjects s ON s.id = t.subject_id
       JOIN exams e ON e.id = s.exam_id
       WHERE t.id = $1 AND e.user_id = $2`,
      [req.params.topicId, req.userId]
    );
    if (!own.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Conteúdo não encontrado.' });
    }

    const nextStudied = !own.rows[0].studied;
    const { rows } = await client.query(
      `UPDATE topics
       SET studied = $1, studied_at = CASE WHEN $1 THEN NOW() ELSE NULL END
       WHERE id = $2
       RETURNING id, subject_id, title, studied`,
      [nextStudied, req.params.topicId]
    );

    let streakUpdated = false;
    let userRow = null;
    if (nextStudied) {
      const uRes = await client.query(
        `UPDATE users
         SET streak_days = CASE WHEN last_study_date IS DISTINCT FROM CURRENT_DATE THEN streak_days + 1 ELSE streak_days END,
             best_streak = GREATEST(best_streak, CASE WHEN last_study_date IS DISTINCT FROM CURRENT_DATE THEN streak_days + 1 ELSE streak_days END),
             last_study_date = CURRENT_DATE
         WHERE id = $1
         RETURNING streak_days, best_streak, last_study_date`,
        [req.userId]
      );
      userRow = uRes.rows[0];
      streakUpdated = true;
    }

    await client.query('COMMIT');
    const t = rows[0];
    return res.json({
      topic: { id: t.id, subjectId: t.subject_id, title: t.title, studied: t.studied },
      streakUpdated,
      user: userRow
        ? {
            streakDays: userRow.streak_days,
            bestStreak: userRow.best_streak,
            lastStudyDate: userRow.last_study_date,
          }
        : null,
    });
  } catch (err) {
    await client.query('ROLLBACK');
    return next(err);
  } finally {
    client.release();
  }
});

export default router;
