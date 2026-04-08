function chatResponse(message) {
  const lower = message.toLowerCase();
  if (lower.includes('loan') || lower.includes('kopa')) {
    return 'Your loan support request is received. We can help with borrower/lender setup, repayment terms, and service issues 24/7.';
  }
  if (lower.includes('payment') || lower.includes('lipa')) {
    return 'Enter your repayment amount and loan ID. If you agreed on auto-deduction from incoming funds, the app can handle the repayment automatically.';
  }
  if (lower.includes('support') || lower.includes('help') || lower.includes('customer')) {
    return 'Support is available 24/7. If you miss a repayment, customer support will step in and help resolve the loan agreement.';
  }
  return 'Welcome to the 24/7 loan support chatbot. Ask about loan requests, repayment plans, or how to open a support ticket.';
}

module.exports = { chatResponse };
