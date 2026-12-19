import { HttpError } from '../utils/http-error.js';

export function authorize(...allowedRoles) {
  return function roleGuard(req, res, next) {
    if (!req.user || !req.user.roles.some((role) => allowedRoles.includes(role))) {
      return next(new HttpError(403, 'You do not have permission to perform this action'));
    }

    return next();
  };
}
