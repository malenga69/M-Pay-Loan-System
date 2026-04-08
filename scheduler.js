const { db } = require('./db');
const { recordRepayment } = require('./models');

function getIntervalDays(paymentFrequency) {
  switch (paymentFrequency) {
    case 'daily':
      return 1;
    case 'weekly':
      return 7;
    case 'monthly':
      return 30;
    default:
      return 0;
  }
}

function advancePaymentDate(currentDate, paymentFrequency) {
  const intervalDays = getIntervalDays(paymentFrequency);
  if (!intervalDays) return null;
  const next = new Date(currentDate);
  next.setDate(next.getDate() + intervalDays);
  return next.toISOString();
}

function calculateScheduledPayment(loan) {
  const remaining = Number((loan.total_due - loan.paid_amount).toFixed(2));
  if (remaining <= 0) return 0;
  if (loan.installment_amount && loan.installment_amount > 0) {
    return Math.min(remaining, loan.installment_amount);
  }
  const intervalDays = getIntervalDays(loan.payment_frequency);
  if (!intervalDays || !loan.term_days) {
    return remaining;
  }
  const periods = Math.max(1, Math.ceil(loan.term_days / intervalDays));
  return Number((loan.total_due / periods).toFixed(2));
}

function getScheduledLoans() {
  return db
    .prepare(
      "SELECT * FROM loans WHERE status = 'active' AND payment_frequency != 'on_receive' AND next_payment_date IS NOT NULL AND next_payment_date <= ? ORDER BY next_payment_date ASC"
    )
    .all(new Date().toISOString());
}

function markLateLoans() {
  const now = new Date().toISOString();
  db.prepare(
    "UPDATE loans SET status = 'overdue' WHERE status = 'active' AND due_date IS NOT NULL AND due_date < ?"
  ).run(now);
}

function processScheduledPayments() {
  markLateLoans();
  const loans = getScheduledLoans();
  const processed = [];

  for (const loan of loans) {
    const paymentAmount = calculateScheduledPayment(loan);
    if (paymentAmount <= 0) continue;

    const repayment = recordRepayment(loan.id, paymentAmount, 'Scheduled auto repayment');
    const nextDate = advancePaymentDate(
      loan.next_payment_date || loan.created_at || loan.due_date,
      loan.payment_frequency
    );

    if (repayment.status === 'paid') {
      db.prepare('UPDATE loans SET next_payment_date = NULL, last_auto_payment_at = ? WHERE id = ?')
        .run(new Date().toISOString(), loan.id);
    } else {
      db.prepare('UPDATE loans SET next_payment_date = ?, last_auto_payment_at = ? WHERE id = ?')
        .run(nextDate, new Date().toISOString(), loan.id);
    }

    processed.push({
      loan_id: loan.id,
      payment_amount: paymentAmount,
      next_payment_date: repayment.status === 'paid' ? null : nextDate,
      remaining_amount: Number((repayment.total_due - repayment.paid_amount).toFixed(2)),
      status: repayment.status,
    });
  }

  return processed;
}

function runScheduledPayments() {
  const processed = processScheduledPayments();
  return {
    processed_count: processed.length,
    processed,
    timestamp: new Date().toISOString(),
  };
}

function startScheduler(intervalMs = 1000 * 60 * 5) {
  console.log(`Loan scheduler started, running every ${intervalMs / 1000 / 60} minutes.`);
  runScheduledPayments();
  setInterval(() => {
    try {
      const result = runScheduledPayments();
      if (result.processed_count > 0) {
        console.log('Scheduled loan payments processed:', result);
      }
    } catch (err) {
      console.error('Loan scheduler error:', err);
    }
  }, intervalMs);
}

module.exports = { startScheduler, runScheduledPayments };
