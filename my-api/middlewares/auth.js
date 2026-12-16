import jwt from 'jsonwebtoken';
import createError from 'http-errors';

// Vérifie le header « Authorization: Bearer <token> » et remplit req.currentPlayer
export function authenticate(req, res, next) {
  const [scheme, token] = (req.get('Authorization') ?? '').split(' ');
  if (scheme !== 'Bearer' || !token) {
    throw createError(401, 'Missing bearer token');
  }

  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    req.currentPlayer = { id: payload.sub, role: payload.role };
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