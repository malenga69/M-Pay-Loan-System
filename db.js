const Database = require('better-sqlite3');
const path = require('path');

const db = new Database(path.join(__dirname, '..', 'loans.db'));

function addColumnIfMissing(table, columnName, columnSql) {
  const columns = db
    .prepare(`PRAGMA table_info(${table})`)
    .all()
    .map((column) => column.name);
  if (!columns.includes(columnName)) {
    db.prepare(columnSql).run();
  }
}

function initDb() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      phone TEXT UNIQUE NOT NULL,
      sim_number TEXT UNIQUE,
      balance REAL DEFAULT 0,
      display_name TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      type TEXT NOT NULL,
      amount REAL NOT NULL,
      reference TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS loans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      borrower_id INTEGER NOT NULL,
      lender_id INTEGER NOT NULL,
      amount REAL NOT NULL,
      interest_rate REAL NOT NULL,
      total_due REAL NOT NULL,
      paid_amount REAL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'requested',
      term_days INTEGER NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      due_date TEXT,
      notes TEXT,
      installment_amount REAL,
      auto_deduct_percent REAL DEFAULT 0,
      payment_frequency TEXT DEFAULT 'on_receive',
      next_payment_date TEXT,
      last_auto_payment_at TEXT,
      FOREIGN KEY(borrower_id) REFERENCES users(id),
      FOREIGN KEY(lender_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS repayments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      loan_id INTEGER NOT NULL,
      amount REAL NOT NULL,
      paid_at TEXT DEFAULT CURRENT_TIMESTAMP,
      notes TEXT,
      FOREIGN KEY(loan_id) REFERENCES loans(id)
    );

    CREATE TABLE IF NOT EXISTS support_tickets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      loan_id INTEGER,
      message TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(user_id) REFERENCES users(id),
      FOREIGN KEY(loan_id) REFERENCES loans(id)
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      message TEXT NOT NULL,
      response TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);

  addColumnIfMissing(
    'loans',
    'installment_amount',
    'ALTER TABLE loans ADD COLUMN installment_amount REAL'
  );
  addColumnIfMissing(
    'loans',
    'auto_deduct_percent',
    'ALTER TABLE loans ADD COLUMN auto_deduct_percent REAL DEFAULT 0'
  );
  addColumnIfMissing(
    'loans',
    'payment_frequency',
    "ALTER TABLE loans ADD COLUMN payment_frequency TEXT DEFAULT 'on_receive'"
  );
  addColumnIfMissing(
    'loans',
    'next_payment_date',
    'ALTER TABLE loans ADD COLUMN next_payment_date TEXT'
  );
  addColumnIfMissing(
    'loans',
    'last_auto_payment_at',
    'ALTER TABLE loans ADD COLUMN last_auto_payment_at TEXT'
  );
  addColumnIfMissing(
    'loans',
    'next_payment_date',
    'ALTER TABLE loans ADD COLUMN next_payment_date TEXT'
  );
  addColumnIfMissing(
    'loans',
    'last_auto_payment_at',
    'ALTER TABLE loans ADD COLUMN last_auto_payment_at TEXT'
  );
  addColumnIfMissing(
    'users',
    'sim_number',
    'ALTER TABLE users ADD COLUMN sim_number TEXT UNIQUE'
  );
  addColumnIfMissing(
    'users',
    'balance',
    'ALTER TABLE users ADD COLUMN balance REAL DEFAULT 0'
  );
}

module.exports = { db, initDb };
