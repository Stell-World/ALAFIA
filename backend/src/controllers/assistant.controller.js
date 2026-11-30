import { askGemini } from '../services/gemini.service.js';
import { EMERGENCY_REPLY, isEmergencyConcern } from '../services/medicalSafety.js';

export async function postAssistantMessage(req, res, next) {
  try {
    const message = req.body?.message;

    if (typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({ error: 'Le message est obligatoire.' });
    }

    if (message.length > 2000) {
      return res.status(400).json({
        error: 'Le message est trop long (maximum 2000 caractères).'
      });
    }

    const cleaned = message.trim();

    if (isEmergencyConcern(cleaned)) {
      return res.status(200).json({ reply: EMERGENCY_REPLY });
    }

    const reply = await askGemini(cleaned);
    return res.status(200).json({ reply });
  } catch (error) {
    next(error);
  }
}
