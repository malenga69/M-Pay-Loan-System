const { db } = require('./db');

function normalizePhone(phone) {
  if (!phone) return null;
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.startsWith('0') && digits.length === 10) {
    return `254${digits.slice(1)}`;
  }
  if (digits.startsWith('254') && digits.length === 12) {
    return digits;
  }
  if (digits.startsWith('7') && digits.length === 9) {
    return `254${digits}`;
  }
  if (digits.startsWith('2540') && digits.length === 13) {
    return digits.slice(1);
  }
  return digits;
}

function createUser({ username, phone, sim_number, display_name }) {
  const normalizedPhone = normalizePhone(phone);
  const normalizedSim = normalizePhone(sim_number);
  const stmt = db.prepare(
    'INSERT INTO users (username, phone, sim_number, display_name) VALUES (?, ?, ?, ?)'
  );
  const info = stmt.run(username, normalizedPhone, normalizedSim, display_name || username);
  return getUserById(info.lastInsertRowid);
}

function getUserById(id) {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
}

function findUser(query) {
  const normalizedPhone = normalizePhone(query);
  const normalizedSim = normalizePhone(query);
  return db
    .prepare('SELECT * FROM users WHERE id = ? OR username = ? OR phone = ? OR sim_number = ?')
    .get(query, query, normalizedPhone, normalizedSim);
}

function resolveUserIdentifier(identifier) {
  if (!identifier) return null;
  const candidate = String(identifier).trim();
  const byId = Number(candidate);
  if (!Number.isNaN(byId) && String(byId) === candidate) {
    const user = getUserById(byId);
    if (user) return user;
  }
  return findUser(candidate);
}

function getPaymentIntervalDays(paymentFrequency) {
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

function calculateNextPaymentDate(baseDate, paymentFrequency) {
  const intervalDays = getPaymentIntervalDays(paymentFrequency);
  if (!intervalDays) return null;
  const next = new Date(baseDate);
  next.setDate(next.getDate() + intervalDays);
  return next.toISOString();
}

function calculateScheduledRepaymentAmount(loan) {
  const remaining = getLoanBalance(loan);
  if (remaining <= 0) return 0;
  if (loan.installment_amount && loan.installment_amount > 0) {
    return Math.min(remaining, loan.installment_amount);
  }

  const intervalDays = getPaymentIntervalDays(loan.payment_frequency);
  if (!intervalDays || !loan.term_days) {
    return remaining;
  }

  const periods = Math.max(1, Math.ceil(loan.term_days / intervalDays));
  return Number((loan.total_due / periods).toFixed(2));
}

function createLoanRequest({
  borrowerId,
  lenderId,
  amount,
  termDays,
  interestRate,
  notes,
  installmentAmount,
  autoDeductPercent,
  paymentFrequency,
}) {
  const totalDue = Number((amount * (1 + interestRate / 100)).toFixed(2));
  const dueDate = new Date(Date.now() + termDays * 24 * 60 * 60 * 1000)
    .toISOString();
  const nextPaymentDate =
    paymentFrequency !== 'on_receive'
      ? calculateNextPaymentDate(Date.now(), paymentFrequency)
      : dueDate;

  const stmt = db.prepare(
    'INSERT INTO loans (borrower_id, lender_id, amount, interest_rate, total_due, term_days, due_date, notes, installment_amount, auto_deduct_percent, payment_frequency, next_payment_date) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  const info = stmt.run(
    borrowerId,
    lenderId,
    amount,
    interestRate,
    totalDue,
    termDays,
    dueDate,
    notes || null,
    installmentAmount || null,
    autoDeductPercent || 0,
    paymentFrequency || 'on_receive',
    nextPaymentDate
  );
  return getLoanById(info.lastInsertRowid);
}

function getLoanById(id) {
  return db.prepare('SELECT * FROM loans WHERE id = ?').get(id);
}

function getLoanBalance(loan) {
  return Number((loan.total_due - loan.paid_amount).toFixed(2));
}

function getLoanNextPaymentDate(loan) {
  if (loan.next_payment_date) return loan.next_payment_date;
  if (loan.payment_frequency === 'on_receive') return loan.due_date;
  return calculateNextPaymentDate(loan.created_at || Date.now(), loan.payment_frequency);
}

function generateRepaymentSchedule(loan) {
  if (!loan) return [];
  const schedule = [];
  const startDate = new Date(loan.created_at || loan.due_date || Date.now());
  let intervalDays = 0;
  switch (loan.payment_frequency) {
    case 'daily':
      intervalDays = 1;
      break;
    case 'weekly':
      intervalDays = 7;
      break;
    case 'monthly':
      intervalDays = 30;
      break;
    case 'on_receive':
    default:
      intervalDays = loan.term_days || 0;
      break;
  }

  if (loan.payment_frequency === 'on_receive' || intervalDays === 0) {
    schedule.push({
      installment_number: 1,
      due_date: loan.due_date,
      amount: getLoanBalance(loan),
      description: 'Due date or auto-deduct whenever money is received',
      status: loan.status === 'paid' ? 'paid' : loan.status === 'overdue' ? 'overdue' : 'upcoming',
    });
    return schedule;
  }

  const periods = Math.max(1, Math.ceil(loan.term_days / intervalDays));
  const installmentAmount =
    loan.installment_amount && loan.installment_amount > 0
      ? loan.installment_amount
      : Number((loan.total_due / periods).toFixed(2));

  let paymentDate = new Date(startDate);
  for (let i = 1; i <= periods; i += 1) {
    paymentDate = new Date(paymentDate.getTime() + intervalDays * 24 * 60 * 60 * 1000);
    schedule.push({
      installment_number: i,
      due_date: paymentDate.toISOString(),
      amount: i === periods ? Number((loan.total_due - installmentAmount * (periods - 1)).toFixed(2)) : installmentAmount,
      status: new Date(paymentDate) < new Date() ? 'due' : 'upcoming',
    });
  }
  return schedule;
}

function getLoanReminderSummary(loanId) {
  const loan = getLoanById(loanId);
  if (!loan) throw new Error('Loan not found');
  const schedule = generateRepaymentSchedule(loan);
  const nextDue = schedule.find((entry) => new Date(entry.due_date) >= new Date()) || null;
  return {
    loan_id: loanId,
    borrower_id: loan.borrower_id,
    lender_id: loan.lender_id,
    total_due: loan.total_due,
    paid_amount: loan.paid_amount,
    remaining_amount: getLoanBalance(loan),
    next_due: nextDue,
    full_schedule: schedule,
    status: loan.status,
  };
}

function getLoanWithPartyInfo(loanId) {
  return db
    .prepare(
      `SELECT
        l.*,
        b.username AS borrower_username,
        b.phone AS borrower_phone,
        b.display_name AS borrower_name,
        r.username AS lender_username,
        r.phone AS lender_phone,
        r.display_name AS lender_name
      FROM loans l
      JOIN users b ON l.borrower_id = b.id
      JOIN users r ON l.lender_id = r.id
      WHERE l.id = ?`
    )
    .get(loanId);
}

function getLoanRepayments(loanId) {
  return db
    .prepare('SELECT * FROM repayments WHERE loan_id = ? ORDER BY paid_at DESC')
    .all(loanId);
}

function getLoanSupportTickets(loanId) {
  return db
    .prepare('SELECT * FROM support_tickets WHERE loan_id = ? ORDER BY created_at DESC')
    .all(loanId);
}

function getActiveLoansForBorrower(borrowerId) {
  return db
    .prepare(
      "SELECT * FROM loans WHERE borrower_id = ? AND status = 'active' ORDER BY due_date ASC"
    )
    .all(borrowerId);
}

function createTransaction({ userId, type, amount, reference }) {
  const stmt = db.prepare(
    'INSERT INTO transactions (user_id, type, amount, reference) VALUES (?, ?, ?, ?)'
  );
  const info = stmt.run(userId, type, amount, reference || null);
  return db.prepare('SELECT * FROM transactions WHERE id = ?').get(info.lastInsertRowid);
}

function getUserTransactions(userId) {
  return db
    .prepare('SELECT * FROM transactions WHERE user_id = ? ORDER BY created_at DESC')
    .all(userId);
}

function getUserSupportTickets(userId) {
  return db
    .prepare('SELECT * FROM support_tickets WHERE user_id = ? ORDER BY created_at DESC')
    .all(userId);
}

function resolveSupportTicket(ticketId) {
  const ticket = db
    .prepare('SELECT * FROM support_tickets WHERE id = ?')
    .get(ticketId);
  if (!ticket) throw new Error('Ticket not found');

  db.prepare('UPDATE support_tickets SET status = ? WHERE id = ?').run('closed', ticketId);
  return db.prepare('SELECT * FROM support_tickets WHERE id = ?').get(ticketId);
}

function calculateAutoDeduction(loan, receivedAmount) {
  const remaining = getLoanBalance(loan);
  if (remaining <= 0) {
    return 0;
  }

  if (loan.auto_deduct_percent && loan.auto_deduct_percent > 0) {
    return Math.min(
      remaining,
      Number((receivedAmount * (loan.auto_deduct_percent / 100)).toFixed(2))
    );
  }

  if (loan.installment_amount && loan.installment_amount > 0) {
    return Math.min(remaining, loan.installment_amount);
  }

  return Math.min(remaining, Number((receivedAmount * 0.1).toFixed(2)));
}

function acceptLoan(loanId) {
  const loan = getLoanById(loanId);
  if (!loan) throw new Error('Loan not found');
  if (loan.status !== 'requested') throw new Error('Loan is not in requested state');

  db.prepare('UPDATE loans SET status = ? WHERE id = ?').run('active', loanId);
  return getLoanById(loanId);
}

function recordRepayment(loanId, amount, notes) {
  const loan = getLoanById(loanId);
  if (!loan) throw new Error('Loan not found');
  if (!['active', 'overdue'].includes(loan.status)) {
    throw new Error('Loan must be active or overdue to repay');
  }

  const paidAmount = Number((loan.paid_amount + amount).toFixed(2));
  const status =
    paidAmount >= loan.total_due
      ? 'paid'
      : loan.due_date < new Date().toISOString()
      ? 'overdue'
      : 'active';

  db.prepare('INSERT INTO repayments (loan_id, amount, notes) VALUES (?, ?, ?)').run(
    loanId,
    amount,
    notes || null
  );
  db.prepare('UPDATE loans SET paid_amount = ?, status = ? WHERE id = ?').run(
    paidAmount,
    status,
    loanId
  );

  return getLoanById(loanId);
}

function recordIncomingPayment(loanId, receivedAmount, notes) {
  const loan = getLoanById(loanId);
  if (!loan) throw new Error('Loan not found');
  if (!['active', 'overdue'].includes(loan.status)) {
    throw new Error('Loan must be active or overdue to apply incoming payment');
  }

  const deduction = calculateAutoDeduction(loan, Number(receivedAmount));
  if (deduction <= 0) {
    throw new Error('No repayment amount could be calculated for this loan');
  }

  const paidAmount = Number((loan.paid_amount + deduction).toFixed(2));
  const status =
    paidAmount >= loan.total_due
      ? 'paid'
      : loan.due_date < new Date().toISOString()
      ? 'overdue'
      : 'active';

  db.prepare('INSERT INTO repayments (loan_id, amount, notes) VALUES (?, ?, ?)').run(
    loanId,
    deduction,
    notes || `Auto repayment from incoming amount ${receivedAmount}`
  );
  db.prepare('UPDATE loans SET paid_amount = ?, status = ? WHERE id = ?').run(
    paidAmount,
    status,
    loanId
  );

  return getLoanById(loanId);
}

function depositToUser(userId, amount, notes) {
  const user = getUserById(userId);
  if (!user) throw new Error('User not found');
  if (amount <= 0) throw new Error('Deposit amount must be positive');

  const newBalance = Number((user.balance + amount).toFixed(2));
  db.prepare('UPDATE users SET balance = ? WHERE id = ?').run(newBalance, userId);
  createTransaction({
    userId,
    type: 'deposit',
    amount,
    reference: notes || 'Wallet deposit',
  });

  const loans = getActiveLoansForBorrower(userId);
  const applied = [];
  let remaining = amount;

  for (const loan of loans) {
    if (remaining <= 0) break;
    if (loan.auto_deduct_percent <= 0 && loan.payment_frequency !== 'on_receive') continue;
    const deduction = calculateAutoDeduction(loan, Number(remaining));
    if (deduction <= 0) continue;

    const updatedLoan = recordIncomingPayment(loan.id, deduction, `Auto repayment from deposit of ${amount}`);
    remaining = Number((remaining - deduction).toFixed(2));
    applied.push({ loan_id: loan.id, deduction, updatedLoan });
  }

  if (remaining !== amount) {
    const updatedBalance = Number((newBalance - (amount - remaining)).toFixed(2));
    db.prepare('UPDATE users SET balance = ? WHERE id = ?').run(updatedBalance, userId);
    createTransaction({
      userId,
      type: 'auto_repayment',
      amount: Number((amount - remaining).toFixed(2)),
      reference: 'Automatic loan repayment triggered by deposit',
    });
    return { userId, deposited: amount, remaining_balance: updatedBalance, applied };
  }

  return { userId, deposited: amount, remaining_balance: newBalance, applied };
}

function getUserBalance(userId) {
  const user = getUserById(userId);
  if (!user) throw new Error('User not found');
  return { userId, balance: user.balance };
}

function getLoansForUser(userId) {
  return db
    .prepare('SELECT * FROM loans WHERE borrower_id = ? OR lender_id = ? ORDER BY created_at DESC')
    .all(userId, userId);
}

function getLoansForStaff() {
  return db.prepare('SELECT * FROM loans ORDER BY created_at DESC').all();
}

function createSupportTicket({ userId, loanId, message }) {
  const stmt = db.prepare(
    'INSERT INTO support_tickets (user_id, loan_id, message) VALUES (?, ?, ?)'
  );
  const info = stmt.run(userId, loanId || null, message);
  return db.prepare('SELECT * FROM support_tickets WHERE id = ?').get(info.lastInsertRowid);
}

function updateSupportTicketStatus(ticketId, status) {
  const ticket = db
    .prepare('SELECT * FROM support_tickets WHERE id = ?')
    .get(ticketId);
  if (!ticket) throw new Error('Ticket not found');

  db.prepare('UPDATE support_tickets SET status = ? WHERE id = ?').run(status, ticketId);
  return db.prepare('SELECT * FROM support_tickets WHERE id = ?').get(ticketId);
}

function getLoanSchedule(loanId) {
  const loan = getLoanById(loanId);
  if (!loan) throw new Error('Loan not found');
  return generateRepaymentSchedule(loan);
}

function getUpcomingLoanReminders(daysAhead = 7) {
  const loans = db
    .prepare("SELECT * FROM loans WHERE status IN ('active', 'overdue') ORDER BY due_date ASC")
    .all();
  const now = new Date();
  const cutoff = new Date(now.getTime() + daysAhead * 24 * 60 * 60 * 1000);
  return loans
    .map((loan) => ({ loan_id: loan.id, reminder: getLoanReminderSummary(loan.id) }))
    .filter((item) => {
      const nextDue = item.reminder.next_due;
      return nextDue && new Date(nextDue.due_date) <= cutoff;
    });
}

function getOpenSupportTickets() {
  return db
    .prepare('SELECT * FROM support_tickets WHERE status = ? ORDER BY created_at DESC')
    .all('open');
}

function saveChatMessage({ userId, message, response }) {
  const stmt = db.prepare(
    'INSERT INTO chat_messages (user_id, message, response) VALUES (?, ?, ?)'
  );
  const info = stmt.run(userId || null, message, response);
  return db.prepare('SELECT * FROM chat_messages WHERE id = ?').get(info.lastInsertRowid);
}

module.exports = {
  createUser,
  getUserById,
  findUser,
  resolveUserIdentifier,
  createLoanRequest,
  getLoanById,
  getLoanWithPartyInfo,
  getLoanRepayments,
  getLoanSupportTickets,
  getUserSupportTickets,
  acceptLoan,
  recordRepayment,
  recordIncomingPayment,
  getLoanSchedule,
  getLoanReminderSummary,
  getUpcomingLoanReminders,
  getLoansForUser,
  getLoansForStaff,
  getUserBalance,
  getUserTransactions,
  depositToUser,
  createSupportTicket,
  updateSupportTicketStatus,
  getOpenSupportTickets,
  saveChatMessage,
};
