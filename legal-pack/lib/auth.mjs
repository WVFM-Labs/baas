// One bearer token protects the API. The token is read from the environment on
// each request, so a restart is the only way to rotate it.
import { bearerToken, packToken, tokenMatches } from './deploy.mjs';

export function requireToken(req, res, next) {
  const expected = packToken();
  if (!expected) return next();
  if (tokenMatches(expected, bearerToken(req.get('authorization') || ''))) {
    req.tokenAuthorized = true;
    return next();
  }
  return res.status(401).json({
    error: { code: 'unauthorized', message: 'Send Authorization: Bearer <LEGAL_PACK_TOKEN>.' },
  });
}
