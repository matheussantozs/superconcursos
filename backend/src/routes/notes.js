import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();
router.use(requireAuth);

const noteSchema = z.object({
  examId: z.string().uuid(),
  subjectId: z.string().uuid(),
  hours: z.number().min(0).max(9999).default(0),
  questions: z.number().int().min(0).max(1000000).default(0),
  content: z.string().max(10000).default(''),
});

router.get('/', async (req, res, next) => {
  try {
    const { examId, subjectId } = req.query;
    const params = [req.userId];
    let sql = `SELECT id, exam_id, subject_id, study_hours, questions_solved, content, updated_at
               FROM study_notes WHERE user_id = $1`;

    if (examId && examId !== 'all') {
      params.push(examId);
      sql += ` AND exam_id = $${params.length}`;
    }
    if (subjectId && subjectId !== 'all') {
      params.push(subjectId);
      sql += ` AND subject_id = $${params.length}`;
    }
    sql += ` ORDER BY updated_at DESC`;

    const { rows } = await pool.query(sql, params);
    return res.json({
      notes: rows.map((n) => ({
        id: n.id,
        examId: n.exam_id,
        subjectId: n.subject_id,
        hours: Number(n.study_hours),
        questions: n.questions_solved,
        content: n.content,
        updatedAt: n.updated_at,
      })),
    });
  } catch (err) {
    return next(err);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const data = noteSchema.parse(req.body);
    const own = await pool.query(
      `SELECT s.id FROM subjects s JOIN exams e ON e.id = s.exam_id
       WHERE s.id = $1 AND e.id = $2 AND e.user_id = $3`,
      [data.subjectId, data.examId, req.userId]
    );
    if (!own.rows[0]) return res.status(403).json({ error: 'Concurso ou matéria inválidos.' });

    const { rows } = await pool.query(
      `INSERT INTO study_notes (user_id, exam_id, subject_id, study_hours, questions_solved, content)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, exam_id, subject_id, study_hours, questions_solved, content, updated_at`,
      [req.userId, data.examId, data.subjectId, data.hours, data.questions, data.content]
    );
    const n = rows[0];
    return res.status(201).json({
      id: n.id,
      examId: n.exam_id,
      subjectId: n.subject_id,
      hours: Number(n.study_hours),
      questions: n.questions_solved,
      content: n.content,
      updatedAt: n.updated_at,
    });
  } catch (err) {
    return next(err);
  }
});

router.put('/:noteId', async (req, res, next) => {
  try {
    const data = noteSchema.parse(req.body);
    const { rows } = await pool.query(
      `UPDATE study_notes
       SET exam_id = $1, subject_id = $2, study_hours = $3, questions_solved = $4, content = $5, updated_at = NOW()
       WHERE id = $6 AND user_id = $7
       RETURNING id, exam_id, subject_id, study_hours, questions_solved, content, updated_at`,
      [data.examId, data.subjectId, data.hours, data.questions, data.content, req.params.noteId, req.userId]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Nota não encontrada.' });
    const n = rows[0];
    return res.json({
      id: n.id,
      examId: n.exam_id,
      subjectId: n.subject_id,
      hours: Number(n.study_hours),
      questions: n.questions_solved,
      content: n.content,
      updatedAt: n.updated_at,
    });
  } catch (err) {
    return next(err);
  }
});

router.delete('/:noteId', async (req, res, next) => {
  try {
    const { rowCount } = await pool.query(
      `DELETE FROM study_notes WHERE id = $1 AND user_id = $2`,
      [req.params.noteId, req.userId]
    );
    if (!rowCount) return res.status(404).json({ error: 'Nota não encontrada.' });
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

export default router;
