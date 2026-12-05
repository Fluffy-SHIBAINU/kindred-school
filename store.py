"""SQLite by default, Postgres when DATABASE_URL is set."""

import os
import sqlite3
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"


def database_url():
    return (os.environ.get("DATABASE_URL") or "").strip()


def using_postgres():
    return database_url().startswith(("postgres://", "postgresql://"))


def sqlite_path():
    return Path(os.environ.get("SQLITE_PATH") or (DATA / "healthy.sqlite"))


class Row(dict):
    def __getitem__(self, key):
        if isinstance(key, int):
            return list(self.values())[key]
        return super().__getitem__(key)


class Cursor:
    def __init__(self, rows, lastrowid=None, rowcount=0):
        self._rows = rows or []
        self.lastrowid = lastrowid
        self.rowcount = rowcount

    def fetchone(self):
        return self._rows[0] if self._rows else None

    def fetchall(self):
        return list(self._rows)


class Connection:
    def __init__(self, raw, postgres):
        self.raw = raw
        self.postgres = postgres

    def __enter__(self):
        if not self.postgres:
            self.raw.execute("BEGIN IMMEDIATE")
        return self

    def __exit__(self, exc_type, exc, tb):
        try:
            if exc_type:
                self.raw.rollback()
            else:
                self.raw.commit()
        finally:
            self.raw.close()
        return False

    def execute(self, sql, params=()):
        statement = adapt_sql(sql, self.postgres)
        if self.postgres and statement.strip().upper().startswith("PRAGMA TABLE_INFO"):
            return self._pragma(statement)
        cur = self.raw.cursor()
        returning = False
        upper = statement.lstrip().upper()
        if self.postgres and upper.startswith("INSERT") and "RETURNING" not in upper:
            statement = statement.rstrip().rstrip(";") + " RETURNING id"
            returning = True
        cur.execute(statement, tuple(params or ()))
        last = None
        rows = []
        count = cur.rowcount if cur.rowcount is not None else 0
        if returning:
            got = cur.fetchone()
            last = got[0] if got else None
        elif cur.description:
            cols = [item[0] for item in cur.description]
            rows = [Row(zip(cols, rec)) for rec in cur.fetchall()]
        elif not self.postgres:
            last = cur.lastrowid
        return Cursor(rows, last, count)

    def executescript(self, script):
        for part in script.split(";"):
            statement = part.strip()
            if statement:
                self.execute(statement)

    def _pragma(self, statement):
        table = statement.split("(")[-1].split(")")[0].strip()
        cur = self.raw.cursor()
        cur.execute(
            """SELECT ordinal_position, column_name, data_type
               FROM information_schema.columns
               WHERE table_name = %s
               ORDER BY ordinal_position""",
            (table,),
        )
        rows = [Row({0: rec[0], 1: rec[1], 2: rec[2], "column_name": rec[1]}) for rec in cur.fetchall()]
        # Row(zip) style index access uses values() order. Rebuild explicitly.
        fixed = []
        for rec in rows:
            item = Row()
            item[0] = rec[0]
            item[1] = rec[1]
            item[2] = rec[2]
            fixed.append(item)
        return Cursor(fixed)


def adapt_sql(sql, postgres):
    if not postgres:
        return sql
    text = sql.replace("INTEGER PRIMARY KEY", "SERIAL PRIMARY KEY")
    return text.replace("?", "%s")


def connect():
    if using_postgres():
        import psycopg
        url = database_url().replace("postgres://", "postgresql://", 1)
        raw = psycopg.connect(url)
        return Connection(raw, True)
    DATA.mkdir(exist_ok=True)
    raw = sqlite3.connect(sqlite_path(), isolation_level=None)
    raw.row_factory = sqlite3.Row
    return Connection(raw, False)


def column_names(conn, table):
    if conn.postgres:
        rows = conn.execute(
            """SELECT ordinal_position, column_name FROM information_schema.columns
               WHERE table_name = ? ORDER BY ordinal_position""",
            (table,),
        ).fetchall()
        return {row[1] for row in rows}
    rows = conn.execute(f"PRAGMA table_info({table})").fetchall()
    return {row[1] for row in rows}
