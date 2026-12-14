"""SQLite αποθήκευση. Όλα τα ποσά σε λεπτά (INTEGER)."""

from __future__ import annotations

import os
import sqlite3
from pathlib import Path

SCHEMA = """
CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT
);

-- Έσοδα: μία γραμμή ανά πηγή ανά ημέρα (ή βάρδια)
CREATE TABLE IF NOT EXISTS income (
    id          INTEGER PRIMARY KEY,
    date        TEXT NOT NULL,              -- YYYY-MM-DD
    source      TEXT NOT NULL DEFAULT 'Γενικά',
    amount      INTEGER NOT NULL,           -- εισπράξεις με ΦΠΑ, χωρίς tips
    vat_rate    REAL NOT NULL DEFAULT 0,    -- %
    tips        INTEGER NOT NULL DEFAULT 0,
    hours       REAL NOT NULL DEFAULT 0,
    customers   INTEGER NOT NULL DEFAULT 0, -- πελάτες / παραγγελίες / κούρσες
    note        TEXT,
    user        TEXT,
    created_at  TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS ix_income_date ON income(date);

CREATE TABLE IF NOT EXISTS expenses (
    id           INTEGER PRIMARY KEY,
    date         TEXT NOT NULL,
    category     TEXT NOT NULL DEFAULT 'Λοιπά',
    amount       INTEGER NOT NULL,          -- με ΦΠΑ
    vat_rate     REAL NOT NULL DEFAULT 0,
    note         TEXT,
    recurring_id INTEGER REFERENCES recurring(id),
    user         TEXT,
    created_at   TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS ix_expenses_date ON expenses(date);

-- Πάγια: καταχωρούνται αυτόματα μία φορά τον μήνα
CREATE TABLE IF NOT EXISTS recurring (
    id           INTEGER PRIMARY KEY,
    name         TEXT NOT NULL,
    category     TEXT NOT NULL DEFAULT 'Πάγια',
    amount       INTEGER NOT NULL,
    vat_rate     REAL NOT NULL DEFAULT 0,
    day          INTEGER NOT NULL DEFAULT 1,
    start_month  TEXT NOT NULL,             -- YYYY-MM
    active       INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS goals (
    month   TEXT PRIMARY KEY,               -- YYYY-MM ή '*' για προεπιλογή
    amount  INTEGER NOT NULL
);

-- ===== Business =====
CREATE TABLE IF NOT EXISTS suppliers (
    id    INTEGER PRIMARY KEY,
    name  TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS items (
    id         INTEGER PRIMARY KEY,
    name       TEXT NOT NULL UNIQUE,
    base_unit  TEXT NOT NULL                -- g / ml / pcs
);

-- Τιμολόγια και πιστωτικά (kind = invoice | credit)
CREATE TABLE IF NOT EXISTS invoices (
    id           INTEGER PRIMARY KEY,
    supplier_id  INTEGER NOT NULL REFERENCES suppliers(id),
    date         TEXT NOT NULL,
    number       TEXT,
    kind         TEXT NOT NULL DEFAULT 'invoice',
    net          INTEGER NOT NULL DEFAULT 0,
    vat          INTEGER NOT NULL DEFAULT 0,
    note         TEXT
);

CREATE TABLE IF NOT EXISTS invoice_lines (
    id                INTEGER PRIMARY KEY,
    invoice_id        INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
    item_id           INTEGER NOT NULL REFERENCES items(id),
    qty               REAL NOT NULL,        -- σε μονάδα αγοράς
    unit              TEXT NOT NULL,
    unit_price        INTEGER NOT NULL,     -- λεπτά χωρίς ΦΠΑ ανά μονάδα αγοράς
    vat_rate          REAL NOT NULL DEFAULT 0,
    price_per_base    REAL NOT NULL         -- λεπτά ανά g / ml / τεμ.
);

CREATE TABLE IF NOT EXISTS payments (
    id           INTEGER PRIMARY KEY,
    supplier_id  INTEGER NOT NULL REFERENCES suppliers(id),
    date         TEXT NOT NULL,
    amount       INTEGER NOT NULL,
    note         TEXT
);

-- Προϊόντα που πουλάς και οι συνταγές τους
CREATE TABLE IF NOT EXISTS products (
    id          INTEGER PRIMARY KEY,
    name        TEXT NOT NULL UNIQUE,
    price       INTEGER NOT NULL DEFAULT 0,  -- τιμή πώλησης με ΦΠΑ
    vat_rate    REAL NOT NULL DEFAULT 13,
    portions    REAL NOT NULL DEFAULT 1,
    last_cost   REAL                          -- τελευταίο κόστος μερίδας (λεπτά) για ειδοποιήσεις
);

CREATE TABLE IF NOT EXISTS recipe_lines (
    id          INTEGER PRIMARY KEY,
    product_id  INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    item_id     INTEGER NOT NULL REFERENCES items(id),
    qty         REAL NOT NULL,
    unit        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS alerts (
    id          INTEGER PRIMARY KEY,
    created_at  TEXT DEFAULT CURRENT_TIMESTAMP,
    product_id  INTEGER REFERENCES products(id) ON DELETE CASCADE,
    old_cost    REAL,
    new_cost    REAL,
    message     TEXT,
    seen        INTEGER NOT NULL DEFAULT 0
);

-- Χρήστες με PIN (Business)
CREATE TABLE IF NOT EXISTS users (
    id        INTEGER PRIMARY KEY,
    name      TEXT NOT NULL UNIQUE,
    pin_hash  TEXT NOT NULL,
    salt      TEXT NOT NULL,
    role      TEXT NOT NULL DEFAULT 'staff'   -- admin | staff
);
"""


def default_path() -> Path:
    env = os.environ.get("METRIMA_DB")
    if env:
        return Path(env)
    return Path.cwd() / "data" / "metrima.db"


def connect(path: str | Path | None = None) -> sqlite3.Connection:
    p = Path(path) if path else default_path()
    if str(p) != ":memory:":
        p.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(p))
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.executescript(SCHEMA)
    return conn


def get_setting(conn, key: str, default=None):
    row = conn.execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone()
    return row["value"] if row else default


def set_setting(conn, key: str, value) -> None:
    conn.execute("INSERT INTO settings(key,value) VALUES(?,?) "
                 "ON CONFLICT(key) DO UPDATE SET value=excluded.value", (key, str(value)))
    conn.commit()
