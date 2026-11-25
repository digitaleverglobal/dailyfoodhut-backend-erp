const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { Op } = require('sequelize');
const sendResponse = require('../shared/sendResponse');
const entries = [
  { manufacturerId: 1, date: '2026-09-01', type: 'MIXER_WAGE', debit: 100, credit: 0 },
  { manufacturerId: 1, date: '2026-09-02', type: 'PAYMENT', debit: 0, credit: 40 },
  { manufacturerId: 1, date: '2026-10-01', type: 'PAYMENT', debit: 0, credit: 80 },
  { manufacturerId: 2, date: '2026-09-01', type: 'PAYMENT', debit: 0, credit: 999 },
];
function matches(row, where) {
  return Reflect.ownKeys(where).every(key => {
    if (key === Op.or) return where[key].some(part => matches(row, part));
    const value = where[key];
    if (typeof value !== 'object') return row[key] === value;
    return Reflect.ownKeys(value).every(op => {
      if (op === Op.gte) return row[key] >= value[op];
      if (op === Op.lte) return row[key] <= value[op];
      if (op === Op.like) return String(row[key] || '').includes(value[op].slice(1, -1));
      throw new Error('Unexpected operator');
    });
  });
}
const db = {
  manufacturer: { findOne: async () => ({ Id: 1, name: 'Example' }) },
  manufacturerTransaction: {
    count: async ({ where }) => entries.filter(row => matches(row, where)).length,
    findAll: async query => {
      const rows = entries.filter(row => matches(row, query.where));
      if (query.attributes) {
        assert.equal(query.limit, undefined);
        assert.equal(query.offset, undefined);
        return [rows.reduce((sum, row) => ({ totalDebit: sum.totalDebit + row.debit, totalCredit: sum.totalCredit + row.credit }), { totalDebit: 0, totalCredit: 0 })];
      }
      return rows.slice(query.offset, query.offset + query.limit);
    },
  },
  sequelize: { fn: () => {}, col: () => {} },
};
const sandbox = { module: { exports: {} }, require: name => name === '../../../models' ? db : require(require.resolve(name, { paths: [require('node:path').resolve('app/modules/manufacturer')] })) };
vm.runInNewContext(fs.readFileSync('app/modules/manufacturer/manufacturer.service.js', 'utf8'), sandbox);
const service = sandbox.module.exports;
test('history totals cover all pages and survive response serialization', async () => {
  for (const page of [1, 2, 4]) {
    const result = await service.getTransactionHistory(1, { page, limit: 1 });
    assert.equal(result.summary.paidAmount, 120);
    assert.equal(result.summary.totalAdvance, 20);
    assert.equal(result.meta.count, 3);
    let body;
    sendResponse({ locals: {}, status: () => ({ json: value => { body = value; } }) }, { statusCode: 200, success: true, ...result });
    assert.equal(body.summary.paidAmount, 120);
    assert.equal(body.manufacturer.Id, 1);
  }
});
test('date, type and search filters scope both rows and totals', async () => {
  const result = await service.getTransactionHistory(1, { limit: 1, startDate: '2026-09-01', endDate: '2026-09-30' });
  assert.equal(result.meta.count, 2);
  assert.equal(result.summary.paidAmount, 40);
  assert.equal(result.summary.totalDue, 60);
  for (const filter of [{ type: 'PAYMENT' }, { searchTerm: 'PAYMENT' }]) {
    const filtered = await service.getTransactionHistory(1, { ...filter, endDate: '2026-09-30' });
    assert.equal(filtered.meta.count, 1);
    assert.equal(filtered.summary.totalDebit, 0);
    assert.equal(filtered.summary.paidAmount, 40);
  }
  const empty = await service.getTransactionHistory(1, { startDate: '2027-01-01' });
  assert.equal(empty.meta.count, 0);
  assert.equal(empty.summary.paidAmount, 0);
  await assert.rejects(service.getTransactionHistory(1, { startDate: '2026-02-30' }), /valid YYYY-MM-DD/);
});
