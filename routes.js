const express = require('express');
const router = express.Router();
const {
  createUser,
  findUser,
  resolveUserIdentifier,
  createLoanRequest,
  getUserById,
  getLoanById,
  getLoanWithPartyInfo,
  getLoanRepayments,
  getLoanSupportTickets,
  getUserSupportTickets,
  getUserBalance,
  getUserTransactions,
  depositToUser,
  getLoanSchedule,
  getLoanReminderSummary,
  getUpcomingLoanReminders,
  acceptLoan,
  recordRepayment,
  recordIncomingPayment,
  getLoansForUser,
  getLoansForStaff,
  createSupportTicket,
  updateSupportTicketStatus,
  getOpenSupportTickets,
  saveChatMessage,
} = require('./models');
const { chatResponse } = require('./chatbot');
const { runScheduledPayments } = require('./scheduler');

const STAFF_KEY = process.env.STAFF_API_KEY || 'staff-secret';

router.post('/users', (req, res) => {
  const { username, phone, sim_number, display_name } = req.body;
  if (!username || !phone) {
    return res.status(400).json({ error: 'username and phone are required' });
  }
  const user = createUser({ username, phone, sim_number, display_name });
  res.status(201).json(user);
});

router.get('/users/search', (req, res) => {
  const query = req.query.query;
  if (!query) {
    return res.status(400).json({ error: 'query parameter is required' });
  }
  const user = findUser(query);
  if (!user) return res.status(404).json({ error: 'User not found' });
  res.json(user);
});

router.get('/users/:userId/loans', (req, res) => {
  const loans = getLoansForUser(Number(req.params.userId));
  res.json(loans);
});

router.get('/users/:userId/balance', (req, res) => {
  try {
    const balance = getUserBalance(Number(req.params.userId));
    res.json(balance);
  } catch (error) {
    res.status(404).json({ error: error.message });
  }
});

router.get('/users/:userId/transactions', (req, res) => {
  const transactions = getUserTransactions(Number(req.params.userId));
  res.json(transactions);
});

router.post('/users/:userId/deposit', (req, res) => {
  const { amount, notes } = req.body;
  if (!amount || Number(amount) <= 0) {
    return res.status(400).json({ error: 'deposit amount must be a positive number' });
  }

  try {
    const result = depositToUser(Number(req.params.userId), Number(amount), notes);
    res.status(200).json(result);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.post('/loans/request', (req, res) => {
  const {
    borrower_id,
    borrower_query,
    lender_id,
    lender_query,
    amount,
    term_days,
    interest_rate,
    notes,
    installment_amount,
    auto_deduct_percent,
    payment_frequency,
  } = req.body;

  const borrower = borrower_id
    ? getUserById(Number(borrower_id))
    : resolveUserIdentifier(borrower_query);
  const lender = lender_id
    ? getUserById(Number(lender_id))
    : resolveUserIdentifier(lender_query);

  if (!borrower || !lender || !amount || !term_days) {
    return res.status(400).json({
      error:
        'borrower_id/lender_id or borrower_query/lender_query, amount, and term_days are required',
    });
  }
  const loan = createLoanRequest({
    borrowerId: borrower.id,
    lenderId: lender.id,
    amount: Number(amount),
    termDays: Number(term_days),
    interestRate: Number(interest_rate || 5),
    notes,
    installmentAmount: installment_amount ? Number(installment_amount) : null,
    autoDeductPercent: auto_deduct_percent ? Number(auto_deduct_percent) : 0,
    paymentFrequency: payment_frequency || 'on_receive',
  });
  res.status(201).json(loan);
});

router.post('/loans/:loanId/accept', (req, res) => {
  const loan = acceptLoan(Number(req.params.loanId));
  res.json(loan);
});

router.post('/loans/:loanId/repay', (req, res) => {
  const { amount, notes } = req.body;
  if (!amount) {
    return res.status(400).json({ error: 'amount is required' });
  }
  const loan = recordRepayment(Number(req.params.loanId), Number(amount), notes);
  res.json(loan);
});

router.post('/loans/:loanId/incoming-payment', (req, res) => {
  const { received_amount, notes } = req.body;
  if (!received_amount) {
    return res.status(400).json({ error: 'received_amount is required' });
  }
  const loan = recordIncomingPayment(Number(req.params.loanId), Number(received_amount), notes);
  res.json(loan);
});

router.get('/loans/:loanId', (req, res) => {
  const loan = getLoanWithPartyInfo(Number(req.params.loanId));
  if (!loan) return res.status(404).json({ error: 'Loan not found' });
  res.json(loan);
});

router.get('/loans/:loanId/schedule', (req, res) => {
  try {
    res.json(getLoanSchedule(Number(req.params.loanId)));
  } catch (err) {
    res.status(404).json({ error: err.message });
  }
});

router.get('/loans/:loanId/reminders', (req, res) => {
  try {
    res.json(getLoanReminderSummary(Number(req.params.loanId)));
  } catch (err) {
    res.status(404).json({ error: err.message });
  }
});

router.get('/loans/:loanId/repayments', (req, res) => {
  res.json(getLoanRepayments(Number(req.params.loanId)));
});

router.get('/loans/:loanId/support', (req, res) => {
  res.json(getLoanSupportTickets(Number(req.params.loanId)));
});

router.get('/users/:userId/tickets', (req, res) => {
  res.json(getUserSupportTickets(Number(req.params.userId)));
});

router.post('/support/ticket', (req, res) => {
  const { user_id, loan_id, message } = req.body;
  if (!user_id || !message) {
    return res.status(400).json({ error: 'user_id and message are required' });
  }
  const ticket = createSupportTicket({ userId: user_id, loanId: loan_id, message });
  res.status(201).json(ticket);
});

router.post('/support/ticket/:ticketId/resolve', (req, res) => {
  const ticket = updateSupportTicketStatus(Number(req.params.ticketId), 'closed');
  res.json(ticket);
});

router.get('/staff/loans', (req, res) => {
  if (req.header('x-staff-key') !== STAFF_KEY) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  res.json(getLoansForStaff());
});

router.get('/staff/reminders', (req, res) => {
  if (req.header('x-staff-key') !== STAFF_KEY) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  res.json(getUpcomingLoanReminders());
});

router.post('/staff/scheduler/run', (req, res) => {
  if (req.header('x-staff-key') !== STAFF_KEY) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  res.json(runScheduledPayments());
});

router.get('/staff/tickets', (req, res) => {
  if (req.header('x-staff-key') !== STAFF_KEY) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  res.json(getOpenSupportTickets());
});

router.post('/chatbot/message', (req, res) => {
  const { user_id, message } = req.body;
  if (!message) {
    return res.status(400).json({ error: 'message is required' });
  }
  const response = chatResponse(message);
  const saved = saveChatMessage({ userId: user_id, message, response });
  res.json({ ...saved, response });
});

module.exports = router;
