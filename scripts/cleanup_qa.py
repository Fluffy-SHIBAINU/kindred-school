"""Delete rows whose text starts with QA.

Run this after QA finishes. The server does not run it on startup.

    python scripts/cleanup_qa.py
"""

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import server

server.init_db()
if not server.CATALOG.get("boston"):
    server.load_catalog()
print(json.dumps(server.qa_cleanup()))
