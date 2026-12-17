"""Connecting to the database, shared by the loader, the search report and the setup scripts.

DATABASE_URL lives only in the owner's shell, never in a file. For a database that isn't on this
Mac the connection must verify the server's certificate (sslmode=verify-full): download the
database's CA certificate (Supabase: Database settings > SSL) to ~/.postgresql/root.crt, or point
PGSSLROOTCERT at it.
"""
import os
import sys
from pathlib import Path

import psycopg
from psycopg.conninfo import conninfo_to_dict

LOCAL_HOSTS = {None, "", "localhost", "127.0.0.1", "::1"}


def connect(url):
    """Connect, insisting on a verified certificate for any database that isn't on this Mac."""
    info = conninfo_to_dict(url)
    host = info.get("host")
    if host in LOCAL_HOSTS or host.startswith("/"):
        return psycopg.connect(url)
    root = info.get("sslrootcert") or os.environ.get("PGSSLROOTCERT") or Path.home() / ".postgresql" / "root.crt"
    if root != "system" and not Path(root).is_file():
        sys.exit(f"No CA certificate at {root}. Download the database's CA certificate "
                 "(Supabase: Database settings > SSL) and save it there, or set PGSSLROOTCERT.")
    return psycopg.connect(url, sslmode="verify-full", sslrootcert=str(root))


def database_url():
    """DATABASE_URL, or exit with how to set it."""
    return os.environ.get("DATABASE_URL") or sys.exit(
        "Set DATABASE_URL to the database's connection string first (read -s DATABASE_URL && export DATABASE_URL).")
