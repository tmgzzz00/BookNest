import concurrent.futures
import importlib.util
from pathlib import Path
import tempfile
import unittest
import uuid

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("progress", ROOT / "nas/progress_store.py")
progress = importlib.util.module_from_spec(spec)
spec.loader.exec_module(progress)


class ProgressTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.store = progress.ProgressStore(Path(self.temp.name) / "progress.sqlite3")

    def tearDown(self):
        self.temp.cleanup()

    def put(self, revision=0, user=1, book="book-a", fmt="EPUB", mutation=None, position=None):
        return self.store.put(user, book, fmt, revision,
                              position or {"cfi":"epubcfi(/6/2!/4/2/1:12)", "percentage":0.4},
                              "source-v1", mutation or str(uuid.uuid4()))

    def test_users_books_and_formats_are_isolated(self):
        self.put()
        self.assertEqual(self.store.get(2,"book-a","EPUB")["revision"],0)
        self.assertEqual(self.store.get(1,"book-b","EPUB")["revision"],0)
        self.assertEqual(self.store.get(1,"book-a","PDF")["revision"],0)

    def test_duplicate_network_retry_is_idempotent(self):
        mutation = str(uuid.uuid4())
        first = self.put(mutation=mutation)
        retry = self.put(mutation=mutation)
        self.assertEqual(first,retry)
        self.assertEqual(retry["revision"],1)

    def test_stale_device_cannot_overwrite_position(self):
        self.put()
        with self.assertRaises(progress.Conflict) as caught:
            self.put(position={"cfi":"epubcfi(/6/4!/4/2/1:20)","percentage":0.7})
        self.assertEqual(caught.exception.current["revision"],1)

    def test_concurrent_writers_have_one_winner(self):
        def write(_):
            try:
                self.put()
                return "saved"
            except progress.Conflict:
                return "conflict"
        with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
            outcomes = list(pool.map(write,range(8)))
        self.assertEqual(outcomes.count("saved"),1)
        self.assertEqual(outcomes.count("conflict"),7)

    def test_pdf_page_and_offset_roundtrip(self):
        self.put(fmt="PDF",position={"page":127,"y":0.375})
        self.assertEqual(self.store.get(1,"book-a","PDF")["position"],{"page":127,"y":0.375})

    def test_invalid_input_is_rejected(self):
        for position in [{"page":True},{"page":0},{"page":3,"y":float("nan")},{"page":3,"y":2}]:
            with self.assertRaises(ValueError):
                progress.validate_position("PDF",position)
        for position in [{"cfi":"javascript:alert(1)"},{"cfi":"epubcfi(x)","percentage":float("inf")}]:
            with self.assertRaises(ValueError):
                progress.validate_position("EPUB",position)


if __name__ == "__main__":
    unittest.main()
