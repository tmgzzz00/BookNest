"""Calibre-Web extension: same account, filtered library, unified web/app reader.
GPL-3.0-or-later. No password database and no independent authentication bypass.
"""
import hashlib
import json
import os
import uuid
from functools import wraps
from pathlib import Path

from flask import abort, jsonify, redirect, request, send_from_directory, url_for
from flask_wtf.csrf import generate_csrf
from werkzeug.exceptions import HTTPException
from . import calibre_db, config, db, logger
from .cw_login import current_user
from .booknest_progress import Conflict, ProgressStore

EXTENSION_VERSION = "0.1.15"
log = logger.create()


def install(app):
    if app.extensions.get("booknest"):
        return
    assets = Path(__file__).parent / "booknest_assets"
    # Keep state beside app.db, not in the disposable container layer.
    from . import ub
    state_dir = Path(os.environ.get("BOOKNEST_STATE_DIR", str(Path(ub.app_DB_path).parent)))
    state_dir.mkdir(parents=True, exist_ok=True)
    store = ProgressStore(state_dir / "booknest-progress.sqlite3")
    app.extensions["booknest"] = store

    def library_errors(fn):
        @wraps(fn)
        def inner(*args, **kwargs):
            try:
                return fn(*args, **kwargs)
            except HTTPException:
                raise
            except Exception:
                error_id = uuid.uuid4().hex[:12]
                # A failed read must not leave a failed ORM transaction behind.
                try:
                    calibre_db.session.rollback()
                except Exception:
                    pass
                log.exception("BookNest library error id=%s endpoint=%s", error_id, request.endpoint)
                return jsonify(error="BOOKNEST_LIBRARY_ERROR", errorId=error_id), 500
        return inner

    def authenticated(fn):
        @wraps(fn)
        def inner(*args, **kwargs):
            if not current_user.is_authenticated or getattr(current_user, "is_anonymous", True):
                return jsonify(error="LOGIN_REQUIRED"), 401
            if not current_user.role_viewer():
                return jsonify(error="VIEWER_PERMISSION_REQUIRED"), 403
            return fn(*args, **kwargs)
        return inner

    def get_book(book_id, fmt=None):
        book = calibre_db.get_filtered_book(book_id)
        if not book:
            abort(404)
        if fmt and (fmt not in ("EPUB", "PDF") or not any(d.format.upper() == fmt for d in book.data)):
            abort(404)
        return book

    def fingerprint(book, fmt):
        data = next(d for d in book.data if d.format.upper() == fmt)
        # Invalidate positions/caches when the source library entry changes.
        value = f"{book.uuid}:{fmt}:{data.name}:{data.uncompressed_size}:{book.last_modified}"
        return hashlib.sha256(value.encode()).hexdigest()

    @app.route("/reader-sync/v1/bootstrap", endpoint="booknest_bootstrap")
    @authenticated
    def bootstrap():
        return jsonify(protocol=1, recentBooks=True, extensionVersion=EXTENSION_VERSION, user={"id": current_user.id, "name": current_user.name},
                       csrf=generate_csrf(), canDownload=bool(current_user.role_download()))

    @app.route("/reader-sync/v1/recent", endpoint="booknest_recent")
    @authenticated
    @library_errors
    def recent():
        records = store.recent(current_user.id)
        # Query only visible books. Never expose metadata from another account's
        # library or a book hidden/deleted since its position was saved.
        result, seen = [], set()
        for start in range(0, len(records), 100):
            batch = records[start:start + 100]
            visible = {str(book.uuid): book for book in calibre_db.session.query(db.Books)
                       .filter(calibre_db.common_filters(), db.Books.uuid.in_([r["uuid"] for r in batch])).all()}
            for record in batch:
                book = visible.get(record["uuid"])
                fmt = record["format"]
                if not book or record["uuid"] in seen or not any(d.format.upper() == fmt for d in book.data):
                    continue
                formats = [d.format.upper() for d in book.data if d.format.upper() in ("EPUB", "PDF")]
                result.append({"book": {"id": book.id, "uuid": book.uuid, "title": book.title,
                    "authors": [(a.name or "").replace("|", ",") for a in book.authors],
                    "formats": formats, "fingerprints": {f: fingerprint(book, f) for f in formats}},
                    "format": fmt, "progress": record})
                seen.add(record["uuid"])
                if len(result) >= 100:
                    return jsonify(books=result)
        return jsonify(books=result)

    @app.route("/reader-sync/v1/books", endpoint="booknest_books")
    @authenticated
    @library_errors
    def books():
        try:
            offset = max(0, int(request.args.get("offset", 0)))
            limit = min(100, max(1, int(request.args.get("limit", 60))))
        except ValueError:
            abort(400)
        query = calibre_db.session.query(db.Books).filter(calibre_db.common_filters())
        query = query.filter(db.Books.data.any(db.Data.format.in_(["EPUB", "PDF"])))
        search = request.args.get("q", "").strip()[:200]
        if search:
            # Reuse the installed version's Unicode handling and metadata search.
            # Its query can also select read/archive status columns, so use book
            # IDs as a subquery instead of assuming every result is a Book.
            matched_ids = calibre_db.search_query(search, config).with_entities(db.Books.id).order_by(None)
            query = query.filter(db.Books.id.in_(matched_ids))
        total = query.count()
        entries = query.order_by(db.Books.timestamp.desc(), db.Books.id.desc()).offset(offset).limit(limit).all()
        result = []
        for book in entries:
            formats = [d.format.upper() for d in book.data if d.format.upper() in ("EPUB", "PDF")]
            result.append({"id": book.id, "uuid": book.uuid, "title": book.title,
                           "authors": [(a.name or "").replace("|", ",") for a in book.authors], "formats": formats,
                           "fingerprints": {fmt: fingerprint(book, fmt) for fmt in formats},
                           "cover": url_for("web.get_cover", book_id=book.id)})
        return jsonify(books=result, total=total, nextOffset=offset + len(result) if offset + len(result) < total else None)

    @app.route("/reader-sync/v1/books/<int:book_id>", endpoint="booknest_book")
    @authenticated
    @library_errors
    def book_details(book_id):
        book = get_book(book_id)
        formats = [d.format.upper() for d in book.data if d.format.upper() in ("EPUB", "PDF")]
        return jsonify(id=book.id, uuid=book.uuid, title=book.title, authors=[(a.name or "").replace("|", ",") for a in book.authors],
                       formats=formats, fingerprints={fmt: fingerprint(book, fmt) for fmt in formats})

    @app.route("/reader-sync/v1/books/<int:book_id>/<fmt>/progress", methods=["GET", "PUT"], endpoint="booknest_progress")
    @authenticated
    def progress(book_id, fmt):
        fmt = fmt.upper()
        book = get_book(book_id, fmt)
        current_fingerprint = fingerprint(book, fmt)
        if request.method == "GET":
            current = store.get(current_user.id, book.uuid, fmt)
            current["sourceFingerprint"] = current_fingerprint
            return jsonify(current)
        payload = request.get_json(silent=True)
        if not isinstance(payload, dict) or len(request.data) > 20000:
            return jsonify(error="INVALID_POSITION"), 400
        if payload.get("fingerprint") != current_fingerprint:
            return jsonify(error="BOOK_CHANGED", sourceFingerprint=current_fingerprint), 409
        try:
            saved = store.put(current_user.id, book.uuid, fmt, payload.get("revision"),
                              payload.get("position"), current_fingerprint, payload.get("mutationId"))
            return jsonify(saved)
        except Conflict as error:
            return jsonify(error="POSITION_CONFLICT", current=error.current), 409
        except (ValueError, TypeError, AttributeError):
            return jsonify(error="INVALID_POSITION"), 400

    @app.route("/reader-sync/v1/books/<int:book_id>/<fmt>/file", endpoint="booknest_file")
    @authenticated
    @library_errors
    def book_file(book_id, fmt):
        fmt = fmt.upper()
        get_book(book_id, fmt)
        from .web import serve_book
        return serve_book(book_id, fmt.lower(), "None")

    @app.route("/reader-sync/v1/books/<int:book_id>/cover", endpoint="booknest_cover")
    @authenticated
    @library_errors
    def book_cover(book_id):
        get_book(book_id)
        from .web import get_cover
        return get_cover(book_id, "md")

    @app.route("/booknest/<path:filename>", endpoint="booknest_assets")
    def static_assets(filename):
        # UI assets are public; all library/account/file APIs require authentication.
        return send_from_directory(assets, filename)

    @app.before_request
    def unified_reader():
        if request.endpoint == "web.read_book":
            fmt = request.view_args.get("book_format", "").upper()
            if fmt not in ("EPUB", "PDF"):
                return None
            if not current_user.is_authenticated:
                return redirect(url_for("web.login", next=request.url))
            if not current_user.role_viewer():
                abort(403)
            get_book(request.view_args["book_id"], fmt)
            return redirect(url_for("booknest_assets", filename="index.html",
                                    book=request.view_args["book_id"], format=fmt))

    @app.after_request
    def booknest_headers(response):
        if request.endpoint == "booknest_assets":
            response.headers["Content-Security-Policy"] = (
                "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
                "img-src 'self' data: blob:; font-src 'self' data: blob:; "
                "frame-src blob: 'self'; worker-src 'self' blob:; connect-src 'self' blob:; object-src 'none'")
        if request.path.startswith("/reader-sync/"):
            response.headers["Cache-Control"] = "no-store"
        return response

    # Flask runs after_request handlers in reverse order. Apply our CSP after
    # Calibre-Web's default handler, which otherwise disallows EPUB blob frames.
    handlers = app.after_request_funcs[None]
    handlers.remove(booknest_headers)
    handlers.insert(0, booknest_headers)
