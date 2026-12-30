"""Integration tests with Flask/CSRF/SQLAlchemy and a simulated Calibre-Web account/library."""
import importlib.util
import json
import logging
from pathlib import Path
import sys
import tempfile
import types
import unittest
import uuid
from flask import Blueprint, Flask, session
from flask_wtf.csrf import CSRFProtect, generate_csrf
from sqlalchemy import Column, ForeignKey, Integer, String, create_engine, true
from sqlalchemy import literal, or_
from sqlalchemy.orm import selectinload
from unittest.mock import Mock
from sqlalchemy.orm import declarative_base, relationship, sessionmaker
from werkzeug.local import LocalProxy

ROOT = Path(__file__).resolve().parents[1]
Base = declarative_base()


class Book(Base):
    __tablename__ = "books"
    id = Column(Integer, primary_key=True)
    uuid = Column(String)
    title = Column(String)
    timestamp = Column(Integer)
    last_modified = Column(String)
    data = relationship("Data")
    authors = relationship("Author")


class Data(Base):
    __tablename__ = "data"
    id = Column(Integer, primary_key=True)
    book = Column(Integer, ForeignKey("books.id"))
    format = Column(String)
    name = Column(String)
    uncompressed_size = Column(Integer)


class Author(Base):
    __tablename__ = "authors"
    id = Column(Integer, primary_key=True)
    book = Column(Integer, ForeignKey("books.id"))
    name = Column(String)


def load(name, filename):
    spec = importlib.util.spec_from_file_location(name, filename)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


class ApiTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.engine = create_engine("sqlite://")
        Base.metadata.create_all(self.engine)
        self.db_session = sessionmaker(bind=self.engine)()
        for book_id, fmt in [(1,"EPUB"),(2,"PDF"),(3,"EPUB")]:
            b = Book(id=book_id,uuid=f"uuid-{book_id}",title=f"Book {book_id}",timestamp=book_id,last_modified="v1")
            b.data = [Data(format=fmt,name="book",uncompressed_size=100)]
            b.authors = [Author(name="Author")]
            self.db_session.add(b)
        self.db_session.commit()
        app = self.app = Flask("booknest-tests")
        app.secret_key = "test-secret"
        CSRFProtect(app)

        class User:
            @property
            def id(self): return session.get("uid",0)
            @property
            def name(self): return f"user-{self.id}"
            @property
            def is_authenticated(self): return bool(self.id)
            @property
            def is_anonymous(self): return not self.id
            def role_viewer(self): return self.id != 9
            def role_download(self): return self.id != 8

        user = User()
        package = types.ModuleType("fixture_cps")
        package.__path__ = []
        package.config = types.SimpleNamespace()
        package.logger = types.SimpleNamespace(create=lambda:logging.getLogger("booknest-tests"))
        package.db = types.SimpleNamespace(Books=Book,Data=Data)
        package.ub = types.SimpleNamespace(app_DB_path=str(Path(self.temp.name)/"app.db"))
        # All users can see books 1 and 2; user 2 alone may see book 3.
        package.calibre_db = types.SimpleNamespace(
            session=self.db_session,
            common_filters=lambda: true() if user.id == 2 else Book.id != 3,
            get_filtered_book=lambda book_id: self.db_session.query(Book).filter(Book.id == book_id,
                true() if user.id == 2 else Book.id != 3).first())
        self.search_query = Mock(side_effect=lambda term, config: self.db_session.query(Book,literal(False),literal(0))
            .options(selectinload(Book.authors)).filter(or_(Book.title.ilike('%'+term+'%'),Book.authors.any(Author.name.ilike('%'+term+'%')))))
        package.calibre_db.search_query = self.search_query
        self.calibre_db = package.calibre_db
        sys.modules["fixture_cps"] = package
        login = types.ModuleType("fixture_cps.cw_login"); login.current_user = LocalProxy(lambda:user)
        sys.modules[login.__name__] = login
        web = types.ModuleType("fixture_cps.web"); web.serve_book = lambda *args: ("file",200)
        sys.modules[web.__name__] = web
        load("fixture_cps.booknest_progress",ROOT/"nas/progress_store.py")
        extension = load("fixture_cps.booknest_sync",ROOT/"nas/booknest_sync.py")
        blueprint = Blueprint("web",__name__)
        @blueprint.route("/read/<int:book_id>/<book_format>")
        def read_book(book_id,book_format): return "original reader"
        @blueprint.route("/cover/<int:book_id>")
        def get_cover(book_id): return "cover"
        @blueprint.route("/login")
        def login(): return "login"
        app.register_blueprint(blueprint)
        @app.after_request
        def original_headers(response):
            response.headers["Content-Security-Policy"] = "default-src 'self'"
            return response
        extension.install(app)
        self.client = app.test_client()

    def tearDown(self):
        self.db_session.close(); self.engine.dispose(); self.temp.cleanup()

    def login(self, user=1):
        with self.client.session_transaction() as current:
            current["uid"] = user
        return self.client.get("/reader-sync/v1/bootstrap").get_json()["csrf"]

    def payload(self):
        remote = self.client.get("/reader-sync/v1/books/1/EPUB/progress").get_json()
        return {"revision":remote["revision"],"fingerprint":remote["sourceFingerprint"],
                "mutationId":str(uuid.uuid4()),"position":{"cfi":"epubcfi(/6/2!/4/2/1:5)","percentage":0.3}}

    def test_no_anonymous_api_access(self):
        for path in ["bootstrap","recent","books","books/1","books/1/cover","books/1/EPUB/progress","books/1/EPUB/file"]:
            self.assertEqual(self.client.get("/reader-sync/v1/"+path).status_code,401)

    def test_library_visibility_filters_and_file_access(self):
        self.login()
        result = self.client.get("/reader-sync/v1/books").get_json()
        self.assertEqual(result["total"],2)
        self.assertEqual(self.client.get("/reader-sync/v1/books/3").status_code,404)
        self.assertEqual(self.client.get("/reader-sync/v1/books/3/EPUB/file").status_code,404)
        self.assertEqual(self.client.get("/reader-sync/v1/books/1/PDF/file").status_code,404)

    def test_viewer_permission_is_required(self):
        with self.client.session_transaction() as current: current["uid"] = 9
        self.assertEqual(self.client.get("/reader-sync/v1/books").status_code,403)
        self.assertEqual(self.client.get("/read/1/epub").status_code,403)

    def test_csrf_protects_updates(self):
        self.login(); payload=self.payload()
        self.assertEqual(self.client.put("/reader-sync/v1/books/1/EPUB/progress",json=payload).status_code,400)

    def test_korean_search_uses_native_search_with_extra_status_columns(self):
        self.login()
        self.db_session.get(Book,1).title = '삼국지 1권'
        self.db_session.commit()
        response = self.client.get('/reader-sync/v1/books',query_string={'q':'삼국지'})
        self.assertEqual(response.status_code,200)
        self.assertEqual(response.get_json()['total'],1)
        self.assertEqual(response.get_json()['books'][0]['title'],'삼국지 1권')
        self.search_query.assert_called_once()
        self.assertEqual(self.search_query.call_args.args[0],'삼국지')

    def test_search_finds_author_and_keeps_visibility_restrictions(self):
        self.login()
        for book_id in (1,3):
            self.db_session.get(Book,book_id).authors[0].name = '삼국지 편집부'
        self.db_session.commit()
        data = self.client.get('/reader-sync/v1/books',query_string={'q':'삼국지'}).get_json()
        self.assertEqual([b['id'] for b in data['books']],[1])

    def test_search_is_not_limited_to_first_page_and_counts_all_matches(self):
        self.login()
        for book_id in range(10,80):
            b = Book(id=book_id,uuid=f'uuid-{book_id}',title=f'삼국지 {book_id}',timestamp=book_id,last_modified='v1')
            b.data = [Data(format='EPUB',name='book',uncompressed_size=100)]
            self.db_session.add(b)
        self.db_session.commit()
        first = self.client.get('/reader-sync/v1/books',query_string={'q':'삼국지','limit':60}).get_json()
        second = self.client.get('/reader-sync/v1/books',query_string={'q':'삼국지','offset':60,'limit':60}).get_json()
        self.assertEqual(first['total'],70)
        self.assertEqual(len(first['books']),60)
        self.assertEqual(len(second['books']),10)
        self.assertEqual(first['nextOffset'],60)
        self.assertIsNone(second['nextOffset'])

    def test_failed_library_read_has_reference_and_next_request_recovers(self):
        self.login()
        self.search_query.side_effect = RuntimeError('simulated database failure')
        with self.assertLogs('booknest-tests',level='ERROR') as caught:
            failed = self.client.get('/reader-sync/v1/books',query_string={'q':'삼국지'})
        self.assertEqual(failed.status_code,500)
        self.assertEqual(failed.get_json()['error'],'BOOKNEST_LIBRARY_ERROR')
        reference = failed.get_json()['errorId']
        self.assertRegex(reference,r'^[a-f0-9]{12}$')
        self.assertIn(reference,'\n'.join(caught.output))
        self.assertEqual(self.client.get('/reader-sync/v1/books').status_code,200)

    def test_missing_author_name_does_not_break_catalog(self):
        self.login()
        self.db_session.get(Book,1).authors[0].name = None
        self.db_session.commit()
        self.assertEqual(self.client.get('/reader-sync/v1/books').status_code,200)
        self.assertEqual(self.client.get('/reader-sync/v1/books/1').status_code,200)

    def test_sync_isolated_by_account_and_conflicts_return_409(self):
        csrf = self.login(); payload=self.payload()
        first = self.client.put("/reader-sync/v1/books/1/EPUB/progress",json=payload,headers={"X-CSRFToken":csrf})
        self.assertEqual(first.status_code,200)
        retry = self.client.put("/reader-sync/v1/books/1/EPUB/progress",json=payload,headers={"X-CSRFToken":csrf})
        self.assertEqual(retry.get_json()["revision"],1)
        payload["mutationId"] = str(uuid.uuid4())
        self.assertEqual(self.client.put("/reader-sync/v1/books/1/EPUB/progress",json=payload,headers={"X-CSRFToken":csrf}).status_code,409)
        self.login(2)
        self.assertEqual(self.client.get("/reader-sync/v1/books/1/EPUB/progress").get_json()["revision"],0)

    def test_recent_books_restore_on_second_device_and_are_account_scoped(self):
        csrf=self.login(); payload=self.payload()
        self.client.put("/reader-sync/v1/books/1/EPUB/progress",json=payload,headers={"X-CSRFToken":csrf})
        # Independent browser/device session, same account and shared NAS DB.
        second=self.app.test_client()
        with second.session_transaction() as current: current["uid"]=1
        self.assertTrue(second.get("/reader-sync/v1/bootstrap").get_json()["recentBooks"])
        response=second.get("/reader-sync/v1/recent")
        rows=response.get_json()["books"]
        self.assertEqual(rows[0]["book"]["id"],1)
        self.assertEqual(rows[0]["progress"]["position"],payload["position"])
        self.assertEqual(response.headers["Cache-Control"],"no-store")
        self.login(2)
        self.assertEqual(self.client.get("/reader-sync/v1/recent").get_json()["books"],[])

    def test_recent_hides_deleted_and_restricted_books_and_missing_formats(self):
        self.login()
        store=self.app.extensions["booknest"]
        for book in ("uuid-3","uuid-99","uuid-1"):
            store.put(1,book,"PDF",0,{"page":2},"old-source",str(uuid.uuid4()))
        self.assertEqual(self.client.get("/reader-sync/v1/recent").get_json()["books"],[])

    def test_recent_order_is_shared_and_duplicate_formats_are_collapsed(self):
        self.login(); store=self.app.extensions["booknest"]
        for book,fmt,pos in [("uuid-1","EPUB",{"cfi":"epubcfi(a)"}),("uuid-2","PDF",{"page":4})]:
            store.put(1,book,fmt,0,pos,"source",str(uuid.uuid4()))
        with store.connect() as conn:
            conn.execute("UPDATE progress SET updated_at=100 WHERE book_uuid='uuid-1'")
            conn.execute("UPDATE progress SET updated_at=200 WHERE book_uuid='uuid-2'")
        self.assertEqual([r["book"]["id"] for r in self.client.get("/reader-sync/v1/recent").get_json()["books"]],[2,1])

    def test_source_replacement_rejects_old_cfi(self):
        csrf=self.login(); payload=self.payload()
        self.db_session.get(Book,1).last_modified="v2"; self.db_session.commit()
        response=self.client.put("/reader-sync/v1/books/1/EPUB/progress",json=payload,headers={"X-CSRFToken":csrf})
        self.assertEqual(response.status_code,409)
        self.assertEqual(response.get_json()["error"],"BOOK_CHANGED")

    def test_web_read_button_uses_same_reader(self):
        self.login()
        response=self.client.get("/read/1/epub")
        self.assertEqual(response.status_code,302)
        self.assertIn("/booknest/index.html?book=1&format=EPUB",response.location)
        self.assertEqual(self.client.get("/read/1/txt").data,b"original reader")

    def test_booknest_csp_is_applied_after_original_handler(self):
        response=self.client.get("/booknest/index.html")
        self.assertIn("frame-src blob:",response.headers["Content-Security-Policy"])


if __name__ == "__main__": unittest.main()
