import jwt from 'jsonwebtoken';
import createError from 'http-errors';

// Vérifie un JWT et renvoie le joueur qu'il contient. Lance une erreur si le token est absent, faux ou expiré.
// Utilisé par l'API REST (authenticate) et par le WebSocket (realtime/wsServer.js).
export function verifyToken(token) {
  const payload = jwt.verify(token, process.env.JWT_SECRET);
  return { id: payload.sub, role: payload.role };
}

// Vérifie le header « Authorization: Bearer <token> » et remplit req.currentPlayer
export function authenticate(req, res, next) {
  const [scheme, token] = (req.get('Authorization') ?? '').split(' ');
  if (scheme !== 'Bearer' || !token) {
    throw createError(401, 'Missing bearer token');
  }

  try {
    req.currentPlayer = verifyToken(token);
  } catch {
    throw createError(401, 'Invalid or expired token');
  }

  next();
}

// À placer après authenticate : réserve la route aux administrateurs
export function requireAdmin(req, res, next) {
  if (req.currentPlayer.role !== 'admin') {
    throw createError(403, 'Admin only');
  }

  next();
}