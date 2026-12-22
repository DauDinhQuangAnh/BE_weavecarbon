const nodemailer = require('nodemailer');
const config = require('../../config/email');

async function notifyScheduledReport(recipients, code, period) {
  if (!config.enabled) throw new Error('Email is not configured');
  const { from, ...transport } = config;
  await nodemailer.createTransport(transport).sendMail({
    from: from || config.auth.user, bcc: recipients,
    subject: 'WeaveCarbon · ' + code + ' · ' + period,
    text: 'Báo cáo ' + code + ' kỳ ' + period + ' đã vào hàng đợi. Đăng nhập WeaveCarbon để kiểm tra trạng thái.'
  });
}
module.exports = { notifyScheduledReport };
