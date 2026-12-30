import path from 'path';
import { fileURLToPath } from 'url';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { env } from './config/env.js';
import authRoutes from './routes/auth.js';
import examsRoutes from './routes/exams.js';
import notesRoutes from './routes/notes.js';
import accountRoutes from './routes/account.js';
import { errorHandler } from './middleware/errorHandler.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();

app.set('trust proxy', 1);

app.use(
  helmet({
    contentSecurityPolicy: false,
  })
);
app.use(
  cors({
    origin: env.corsOrigin,
    credentials: true,
  })
);
app.use(express.json({ limit: '100kb' }));
app.use(cookieParser());

app.get('/api/health', (_req, res) => res.json({ ok: true }));

app.use('/api/auth', authRoutes);
app.use('/api/exams', examsRoutes);
app.use('/api/notes', notesRoutes);
app.use('/api/account', accountRoutes);

const publicDir = path.resolve(__dirname, '../../public');
app.use(express.static(publicDir));

app.use(errorHandler);

if (process.env.VERCEL !== '1') {
  app.listen(env.port, () => {
    console.log(`ConcursoFlow API rodando em http://localhost:${env.port}`);
  });
}

export default app;
