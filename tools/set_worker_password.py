"""Give the Worker's database role (cookbook_worker) a login and a new password.

  read -s DATABASE_URL && export DATABASE_URL    # the owner's connection string, as for load_db.py
  python tools/set_worker_password.py            # asks for the new password twice, without showing it

The password is hashed (SCRAM-SHA-256) on this Mac, so only the hash reaches the database: it never
appears in shell history, query history or the server log. Use letters and digits only (32 or more),
so it can go into a connection string without escaping. Store it only in your password manager and
in the Hyperdrive config. Run it again to rotate the password, then update Hyperdrive.

It also caps each of the Worker's queries at 5 seconds and its connections at 20.
"""
import os
import re
import sys
from getpass import getpass

from psycopg import sql

from load_db import connect

if __name__ == "__main__":
    url = os.environ.get("DATABASE_URL") or sys.exit("Set DATABASE_URL to the owner's connection string first.")
    password = getpass("New password for cookbook_worker: ")
    if password != getpass("Again: "):
        sys.exit("The two passwords don't match; nothing changed.")
    if not re.fullmatch(r"[A-Za-z0-9]{32,}", password):
        sys.exit("Use 32 or more letters and digits only; nothing changed.")
    with connect(url) as conn:
        hashed = conn.pgconn.encrypt_password(password.encode(), b"cookbook_worker", b"scram-sha-256").decode()
        conn.execute(sql.SQL("alter role cookbook_worker login connection limit 20 password {}").format(sql.Literal(hashed)))
        conn.execute("alter role cookbook_worker set statement_timeout = '5s'")
    print("cookbook_worker can now log in with the new password.")
