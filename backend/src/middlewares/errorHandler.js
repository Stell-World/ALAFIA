export function errorHandler(error, req, res, next) {
  const logCode = error.code || (error.type === 'entity.parse.failed'
    ? 'INVALID_JSON'
    : error.type === 'entity.too.large'
      ? 'PAYLOAD_TOO_LARGE'
      : Number.isInteger(error.status) && error.status >= 400 && error.status < 500
        ? 'REQUEST_REJECTED'
        : 'INTERNAL_SERVER_ERROR');
  console.error(JSON.stringify({
    level: 'error', event: 'request_failed', method: req.method,
    path: req.path, status: error.status || 500, code: logCode
  }));

  if (error.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Requête JSON invalide.' });
  }
  if (error.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Message trop volumineux.' });
  }
  if (error.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ error: 'La pièce jointe dépasse la limite de 10 Mo.' });
  }
  if (error.code === 'LIMIT_UNEXPECTED_FILE' || error.code === 'LIMIT_FILE_COUNT' || error.code === 'LIMIT_FIELD_COUNT') {
    return res.status(400).json({ error: 'Pièce jointe ou formulaire invalide.' });
  }
  if (Number.isInteger(error.status) && error.status >= 400 && error.status < 500) {
    return res.status(error.status).json({ error: error.message || 'Requête invalide.' });
  }
  if (error.status === 503 || error.code === 'DOCUMENT_STORAGE_NOT_CONFIGURED') {
    return res.status(503).json({ error: 'Fonctionnalité momentanément indisponible.' });
  }
  if (error.code === 'DOCUMENT_SCAN_UNAVAILABLE') {
    return res.status(503).json({ error: 'La vérification antivirus est momentanément indisponible.' });
  }
  if (error.code === 'DOCUMENT_INFECTED') {
    return res.status(400).json({ error: 'Le fichier a été bloqué par le contrôle antivirus.' });
  }

  return res.status(500).json({
    error: 'Le service est momentanément indisponible. Réessayez plus tard.'
  });
}
