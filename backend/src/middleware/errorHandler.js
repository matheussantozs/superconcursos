export function errorHandler(err, _req, res, _next) {
  if (err?.name === 'ZodError') {
    return res.status(400).json({
      error: 'Dados inválidos.',
      details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }

  if (err?.code === '23505') {
    return res.status(409).json({ error: 'Registro já existente.' });
  }

  if (err?.code === '22P02') {
    return res.status(400).json({ error: 'Identificador inválido.' });
  }

  console.error('[API ERROR]', err);
  return res.status(500).json({ error: 'Erro interno do servidor.' });
}
