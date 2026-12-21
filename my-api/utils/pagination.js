import createError from 'http-errors';

// Valeurs fixées par la doc OpenAPI (paramètres Page et PageSize)
export const DEFAULT_PAGE_SIZE = 10;
export const MAX_PAGE_SIZE = 100;

// Lit ?page= et ?pageSize= (des chaînes) et renvoie de quoi faire .skip() / .limit().
// Valeur invalide -> 422 au même format que les erreurs de validation Mongoose.
export function parsePagination(query) {
  const page = query.page === undefined ? 1 : Number(query.page);
  const pageSize = query.pageSize === undefined ? DEFAULT_PAGE_SIZE : Number(query.pageSize);

  const errors = {};
  if (!Number.isSafeInteger(page) || page < 1) {
    errors.page = 'page must be an integer greater than or equal to 1';
  }
  if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > MAX_PAGE_SIZE) {
    errors.pageSize = `pageSize must be an integer between 1 and ${MAX_PAGE_SIZE}`;
  }
  if (Object.keys(errors).length > 0) {
    throw createError(422, 'Invalid pagination', { errors });
  }

  return { page, pageSize, skip: (page - 1) * pageSize, limit: pageSize };
}
