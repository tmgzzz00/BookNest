#!/usr/bin/env python3
"""Remove only the BookNest startup hook from Calibre-Web's Python source."""
import ast
import os
from pathlib import Path

root = Path(os.environ.get("CALIBRE_WEB_ROOT", "/app/calibre-web"))
filename = root / "cps" / "__init__.py"
source = filename.read_text(encoding="utf-8")
hook = "    # BOOKNEST_SYNC_V1\n    from .booknest_sync import install as install_booknest\n    install_booknest(app)\n"
updated = source.replace(hook, "")
ast.parse(updated)
filename.write_text(updated, encoding="utf-8")
print("Hook removed. Remove the two BookNest volume mounts before restarting the container.")
print("The progress database is retained; no books or Calibre-Web account data were deleted.")
