#!/usr/bin/env python3
"""Idempotent container-start installer; takes no credentials. GPL-3.0-or-later."""
import ast
import os
from pathlib import Path
import shutil
import sys


def install(root, bundle):
    cps = root / "cps"
    init = cps / "__init__.py"
    source = init.read_text(encoding="utf-8")
    tree = ast.parse(source)
    function = next((n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == "create_app"), None)
    if not function:
        raise RuntimeError("Unsupported Calibre-Web: create_app not found")
    marker = "# BOOKNEST_SYNC_V1"
    if marker not in source:
        returns = [n for n in function.body if isinstance(n, ast.Return) and isinstance(n.value, ast.Name) and n.value.id == "app"]
        if len(returns) != 1:
            raise RuntimeError("Unsupported Calibre-Web: expected one final return app")
        lines = source.splitlines(keepends=True)
        index = returns[0].lineno - 1
        lines.insert(index, "    # BOOKNEST_SYNC_V1\n    from .booknest_sync import install as install_booknest\n    install_booknest(app)\n")
        updated = "".join(lines)
        ast.parse(updated)  # refuse to write syntactically invalid patched source
        backup = init.with_suffix(".py.booknest-original")
        if not backup.exists():
            shutil.copy2(init, backup)
        init.write_text(updated, encoding="utf-8")
    shutil.copy2(bundle / "booknest_sync.py", cps / "booknest_sync.py")
    shutil.copy2(bundle / "progress_store.py", cps / "booknest_progress.py")
    shutil.copytree(bundle / "assets", cps / "booknest_assets", dirs_exist_ok=True)
    print("BookNest sync installed. Existing Calibre-Web account and permissions are retained.")


if __name__ == "__main__":
    root = Path(os.environ.get("CALIBRE_WEB_ROOT", "/app/calibre-web"))
    bundle = Path(__file__).resolve().parent
    if not (root / "cps" / "__init__.py").is_file():
        sys.exit("Calibre-Web source not found. Set CALIBRE_WEB_ROOT to the directory containing cps/.")
    install(root, bundle)
