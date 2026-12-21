import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { parsePagination } from '../utils/pagination.js';

// Tests unitaires : pas d'app ni de base de données, donc pas de mongoose.disconnect().

// Vérifie que parsePagination lève une 422 avec exactement ces champs en erreur
function assertInvalid(query, fields) {
  assert.throws(
    () => parsePagination(query),
    (err) => {
      assert.equal(err.status, 422);
      assert.deepEqual(Object.keys(err.errors).sort(), fields);
      return true;
    }
  );
}

describe('parsePagination', function () {
  it('should use page 1 and pageSize 10 by default', function () {
    assert.deepEqual(parsePagination({}), { page: 1, pageSize: 10, skip: 0, limit: 10 });
  });

  it('should convert query strings and compute skip', function () {
    assert.deepEqual(parsePagination({ page: '3', pageSize: '20' }), {
      page: 3,
      pageSize: 20,
      skip: 40,
      limit: 20
    });
  });

  it('should accept the limits 1 and 100 for pageSize', function () {
    assert.equal(parsePagination({ pageSize: '1' }).pageSize, 1);
    assert.equal(parsePagination({ pageSize: '100' }).pageSize, 100);
  });

  it('should reject an invalid page', function () {
    for (const page of ['0', '-1', 'abc', '1.5', '']) {
      assertInvalid({ page }, ['page']);
    }
  });

  it('should reject an invalid pageSize', function () {
    for (const pageSize of ['0', '101', 'abc', '2.5', '']) {
      assertInvalid({ pageSize }, ['pageSize']);
    }
  });

  it('should report both fields when both are invalid', function () {
    assertInvalid({ page: '0', pageSize: '1000' }, ['page', 'pageSize']);
  });
});
