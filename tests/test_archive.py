import copy
from concurrent.futures import ThreadPoolExecutor
import sqlite3
import tempfile
import unittest
from pathlib import Path
from uuid import uuid4

from archive_store import Archive


class HistoryTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name) / "state/history.sqlite3"
        self.store = Archive(self.path)
        self.key = str(uuid4())
        self.settings = dict(
            zones=[dict(poly=None, cuts=[4, 7, 10], area=80, example=False)],
            lines=[dict(points=[[0, 0], [1, 1]], zone=0, flip=False)],
            cal=None,
            hold=2,
            dwell=15,
            confirm=2,
        )
        self.payload = dict(
            id=self.key,
            rev=1,
            kind="video",
            mode="motion",
            profile="",
            settings=self.settings,
            at=1.2,
            counts=[dict(n=8, d=10, level=3, held=False)],
            out=2,
            events=[
                dict(
                    id=1,
                    at=1.2,
                    kind="level",
                    zone=0,
                    line=None,
                    dir=0,
                    level=3,
                    n=8,
                    actual=None,
                    review="待复核",
                    topic="",
                )
            ],
            checks=[
                dict(
                    frame=30,
                    zone=0,
                    at=1.2,
                    mode="motion",
                    n=8,
                    actual=9,
                    reference=None,
                )
            ],
        )
        self.payload["in"] = 3

    def detail(self):
        return Archive(self.path).handle("detail", {"id": self.key, "offset": 0})

    def test_reopen_and_update(self):
        q = self.payload
        self.store.handle("append", q)
        self.assertEqual(self.detail()["checks"][0]["actual"], 9)
        q["events"][0]["review"] = "误报"
        self.store.handle("append", dict(q, rev=2, at=1.9))
        d = self.detail()
        self.assertEqual(d["events"][0]["review"], "误报")
        self.assertEqual(len(d["samples"]), 1)
        self.assertEqual(d["run"]["incoming"], 3)
        self.assertFalse(self.store.handle("append", q)["saved"])

    def test_rollback(self):
        q = self.payload
        q["events"][0]["topic"] = "not a category"
        with self.assertRaises(ValueError):
            self.store.handle("append", q)
        self.assertFalse(
            self.store.handle("list", dict(day="", kind="", offset=0))["rows"]
        )

    def test_no_media_or_notes(self):
        for extra in ("note", "image", "path", "label", "boxes", "signature"):
            q = copy.deepcopy(self.payload)
            q["events"][0][extra] = "not allowed"
            with self.assertRaises(ValueError):
                self.store.handle("append", q)
        with self.assertRaises(ValueError):
            self.store.handle("append", dict(self.payload, at=float("nan")))

    def test_profile_and_cascade(self):
        arg = dict(name="东门 01", settings=self.settings)
        self.store.handle("profile", arg)
        with self.assertRaises(sqlite3.IntegrityError):
            self.store.handle("profile", arg)
        self.store.handle("append", self.payload)
        self.assertFalse(
            self.store.handle("forget", dict(id=self.key, revision=2))["deleted"]
        )
        self.assertTrue(
            self.store.handle("forget", dict(id=self.key, revision=1))["deleted"]
        )
        with self.store.db() as con:
            for table in ("runs", "samples", "events", "checks"):
                self.assertEqual(
                    con.execute(f"select count(*) from {table}").fetchone()[0], 0
                )
        self.assertEqual(
            self.store.handle("list", dict(day="", kind="", offset=0))["profiles"][0],
            arg,
        )

    def test_withheld_is_not_a_peak(self):
        self.payload["counts"][0]["held"] = True
        self.store.handle("append", self.payload)
        d = self.detail()
        self.assertIsNone(d["run"]["peak"])
        self.assertIsNone(d["samples"][0]["level"])

    def test_parallel_sessions_and_filters(self):
        with ThreadPoolExecutor(max_workers=4) as pool:
            list(
                pool.map(
                    lambda _: self.store.handle(
                        "append", dict(self.payload, id=str(uuid4()))
                    ),
                    range(23),
                )
            )
        for offset, kind, day, n in [
            (0, "video", "", 20),
            (20, "video", "", 3),
            (0, "camera", "", 0),
            (0, "", "2001-01-01", 0),
        ]:
            rows = self.store.handle("list", dict(offset=offset, kind=kind, day=day))
            self.assertEqual(len(rows["rows"]), n)

    def test_previous_schema_keeps_manual_count(self):
        from archive_store import DDL

        path = self.path.with_name("previous.db")
        con = sqlite3.connect(path)
        con.executescript(DDL)
        con.execute(
            "INSERT INTO runs VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
            (self.key, 1, 1, "video", "fast", "", "{}", 1, 1.5, 5, 1, 1),
        )
        con.execute(
            "INSERT INTO checks VALUES(?,?,?,?,?,?,?,?)",
            (self.key, 3, 0, "fast", 0.1, 4, 5, None),
        )
        con.commit()
        con.close()
        row = Archive(path).handle("detail", dict(id=self.key, offset=0))["checks"][0]
        self.assertEqual((row["actual"], row["reason"]), (5, "待复核"))
