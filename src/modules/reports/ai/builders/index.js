const bc01 = require('./bc01');
const bc02 = require('./bc02');
const bc03 = require('./bc03');
const bc04 = require('./bc04');
const bc05 = require('./bc05');
const bc06 = require('./bc06');
const bc07 = require('./bc07');
const bc09 = require('./bc09');
const bc10 = require('./bc10');
const bc08 = require('./bc08');
const bc11 = require('./bc11');
const bc12 = require('./bc12');
const bc13 = require('./bc13');
const bc14 = require('./bc14');
const bc15 = require('./bc15');

const BUILDERS = { 'BC-01': bc01, 'BC-02': bc02, 'BC-03': bc03, 'BC-04': bc04, 'BC-05': bc05, 'BC-06': bc06, 'BC-07': bc07, 'BC-08': bc08, 'BC-09': bc09, 'BC-10': bc10, 'BC-11': bc11, 'BC-12': bc12, 'BC-13': bc13, 'BC-14': bc14, 'BC-15': bc15 };

function builderFor(code) {
  const builder = BUILDERS[code];
  if (!builder) throw new Error(`Unknown AI report code: ${code}`);
  return builder;
}

/** Điều kiện tạo (bước B1). Trả về { ok } hoặc { ok:false, code, message } với thông báo tiếng Việt. */
function checkGate(code, source, params = {}) {
  return builderFor(code).gate(source || {}, params);
}

/** Dựng snapshot bất biến từ dữ liệu nguồn (bước B2). Hàm thuần, không I/O. */
function buildSnapshot(code, source, params = {}) {
  return builderFor(code).build(source, params);
}

module.exports = { checkGate, buildSnapshot, resolveBc01Period: bc01.resolvePeriod };
