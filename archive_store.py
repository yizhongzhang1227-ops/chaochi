"""Local aggregate history. Never accept frames, file paths, track IDs or free-text notes."""

import json
import math
import os
from pathlib import Path
import re
import sqlite3
import sys
import time
from contextlib import contextmanager
from datetime import date

MODES = ("fast", "far", "crowd", "head", "head-far", "motion", "height", "still")
KINDS = ("demo", "photo", "video", "camera", "seq", "folder")
STATES = ("待复核", "复核中", "已核对", "误报", "需跟进")
TOPICS = ("通行空间", "密度变化", "画面遮挡", "进出计数", "现场反馈", "其他客流情况")
DDL = """
CREATE TABLE IF NOT EXISTS runs (
 id TEXT PRIMARY KEY, created INTEGER NOT NULL, updated INTEGER NOT NULL,
 kind TEXT NOT NULL, mode TEXT NOT NULL, profile TEXT NOT NULL, settings TEXT NOT NULL,
 revision INTEGER NOT NULL, duration REAL NOT NULL, peak INTEGER, incoming INTEGER, outgoing INTEGER
);
CREATE INDEX IF NOT EXISTS recent ON runs(created DESC,id);
CREATE TABLE IF NOT EXISTS samples (
 run TEXT REFERENCES runs(id) ON DELETE CASCADE, second INTEGER, zone INTEGER,
 at REAL, people INTEGER, density REAL, level INTEGER, held INTEGER,
 PRIMARY KEY(run,second,zone)
);
CREATE TABLE IF NOT EXISTS events (
 run TEXT REFERENCES runs(id) ON DELETE CASCADE, number INTEGER, at REAL,
 kind TEXT, zone INTEGER, line INTEGER, direction INTEGER, level INTEGER,
 people INTEGER, actual INTEGER, review TEXT, topic TEXT,
 PRIMARY KEY(run,number)
);
CREATE TABLE IF NOT EXISTS checks (
 run TEXT REFERENCES runs(id) ON DELETE CASCADE, frame INTEGER, zone INTEGER, mode TEXT,
 at REAL, people INTEGER, actual INTEGER, reference INTEGER,
 PRIMARY KEY(run,frame,zone,mode)
);
CREATE TABLE IF NOT EXISTS profiles (name TEXT PRIMARY KEY, updated INTEGER, settings TEXT);
PRAGMA user_version=1;
"""


def location():
    custom = os.getenv("CHAOCHI_DB")
    if custom:
        return Path(custom).expanduser().resolve()
    root = (
        Path.home() / "Library/Application Support"
        if sys.platform == "darwin"
        else Path(
            os.getenv("LOCALAPPDATA")
            or os.getenv("XDG_DATA_HOME")
            or Path.home() / ".local/share"
        )
    )
    return root / "Chaochi" / "history.sqlite3"


def require(test):
    if not test:
        raise ValueError("Invalid archive payload")


def obj(x, keys):
    require(type(x) is dict and set(x) == set(keys.split()))
    return x


def number(x, high=1_000_000_000, low=0):
    require(type(x) in (int, float) and low <= x <= high and math.isfinite(x))
    return x


def integer(x, high=1_000_000_000, low=0):
    require(type(x) is int and low <= x <= high)
    return x


def maybe(x, high=1_000_000_000):
    return None if x is None else integer(x, high)


def member(x, options):
    require(x in options)
    return x


def label(x):
    require(
        isinstance(x, str)
        and re.fullmatch(r"[\w \-·（）()]{1,24}", x)
        and x.strip() == x
        and x
    )
    return x


def run_id(x):
    require(isinstance(x, str) and re.fullmatch(r"[0-9a-f-]{36}", x))
    return x


def points(arr, small, large):
    require(type(arr) is list and small <= len(arr) <= large)
    for pt in arr:
        require(type(pt) is list and len(pt) == 2)
        for v in pt:
            number(v, 1)
    require(len({tuple(p) for p in arr}) >= small)


def settings(s):
    obj(s, "zones lines cal hold dwell confirm")
    zones = s["zones"]
    lines = s["lines"]
    require(
        type(zones) is list
        and 1 <= len(zones) <= 6
        and type(lines) is list
        and 1 <= len(lines) <= 4
    )
    for i, z in enumerate(zones):
        obj(z, "poly cuts area example")
        if i:
            points(z["poly"], 3, 128)
        else:
            require(z["poly"] is None)
        number(z["area"], 1e8, 0.001)
        require(
            type(z["example"]) is bool
            and type(z["cuts"]) is list
            and len(z["cuts"]) == 3
        )
        a, b, c = [number(x, 1e6) for x in z["cuts"]]
        require(0 < a < b < c)
    for line in lines:
        obj(line, "points flip zone")
        points(line["points"], 2, 2)
        require(type(line["flip"]) is bool)
        maybe(line["zone"], len(zones) - 1)
    if s["cal"] is not None:
        c = obj(s["cal"], "pts w h")
        points(c["pts"], 4, 4)
        for k in ("w", "h"):
            number(c[k], 1e7, 0.001)
    number(s["hold"], 90)
    number(s["dwell"], 1800, 2)
    integer(s["confirm"], 4, 2)
    return json.dumps(s, allow_nan=False, separators=(",", ":"))


class Archive:
    def __init__(self, path):
        self.path = Path(path)
        self.path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        if not self.path.exists():
            self.path.touch(mode=0o600, exist_ok=True)
        with self.db() as con:
            con.execute("PRAGMA journal_mode=WAL")
            version = con.execute("PRAGMA user_version").fetchone()[0]
            if version not in (0, 1, 2):
                raise RuntimeError("Unsupported archive schema")
            if version == 0:
                con.executescript("BEGIN IMMEDIATE;" + DDL + "COMMIT;")
            if version < 2:
                con.execute("BEGIN IMMEDIATE")
                if con.execute("PRAGMA user_version").fetchone()[0] == 1:
                    con.execute(
                        "ALTER TABLE checks ADD COLUMN reason TEXT NOT NULL DEFAULT '待复核'"
                    )
                    con.execute("PRAGMA user_version=2")

    @contextmanager
    def db(self):
        con = sqlite3.connect(self.path, timeout=3)
        try:
            con.row_factory = sqlite3.Row
            con.execute("PRAGMA foreign_keys=ON")
            with con:
                yield con
        finally:
            con.close()

    def append(self, con, q, now):
        obj(q, "id rev kind mode profile settings at counts in out events checks")
        key = run_id(q["id"])
        rev = integer(q["rev"], low=1)
        at = number(q["at"])
        profile = label(q["profile"]) if q["profile"] != "" else ""
        conf = settings(q["settings"])
        zones = len(q["settings"]["zones"])
        lines = len(q["settings"]["lines"])
        counts = q["counts"]
        require(type(counts) is list and len(counts) == zones)
        for c in counts:
            obj(c, "n d level held")
            integer(c["n"])
            number(c["d"], 1e15)
            integer(c["level"], 3)
            require(type(c["held"]) is bool)
        peak = None if counts[0]["held"] else counts[0]["n"]
        args = (
            key,
            now,
            now,
            member(q["kind"], KINDS),
            member(q["mode"], MODES),
            profile,
            conf,
            rev,
            at,
            peak,
            integer(q["in"]),
            integer(q["out"]),
        )
        con.execute("BEGIN IMMEDIATE")
        old = con.execute(
            "SELECT revision,kind,mode,profile,settings FROM runs WHERE id=?", (key,)
        ).fetchone()
        if old:
            require(tuple(old)[1:] == args[3:7])
            if old["revision"] >= rev:
                return {"saved": False, "revision": old["revision"]}
        con.execute(
            """INSERT INTO runs VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET updated=excluded.updated, revision=excluded.revision,
        duration=excluded.duration, peak=CASE WHEN runs.peak IS NULL OR excluded.peak>runs.peak THEN excluded.peak ELSE runs.peak END,
        incoming=excluded.incoming,outgoing=excluded.outgoing""",
            args,
        )
        for i, c in enumerate(counts):
            con.execute(
                "INSERT OR REPLACE INTO samples VALUES(?,?,?,?,?,?,?,?)",
                (
                    key,
                    int(at),
                    i,
                    at,
                    c["n"],
                    c["d"],
                    None if c["held"] else c["level"],
                    int(c["held"]),
                ),
            )
        for k in ("events", "checks"):
            require(type(q[k]) is list and len(q[k]) <= 500)
        for e in q["events"]:
            obj(e, "id at kind zone line dir level n actual review topic")
            con.execute(
                "INSERT OR REPLACE INTO events VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                (
                    key,
                    integer(e["id"], low=1),
                    number(e["at"]),
                    member(
                        e["kind"],
                        ("level", "flow", "stay", "cut", "review", "quality", "flag"),
                    ),
                    maybe(e["zone"], zones - 1),
                    maybe(e["line"], lines - 1),
                    integer(e["dir"], 1, -1),
                    maybe(e["level"], 3),
                    maybe(e["n"]),
                    maybe(e["actual"]),
                    member(e["review"], STATES),
                    member(e["topic"], ("", *TOPICS)),
                ),
            )
        for c in q["checks"]:
            require(type(c) is dict)
            c = {"reason": "待复核", **c}
            obj(c, "frame zone mode at n actual reference reason")
            con.execute(
                "INSERT OR REPLACE INTO checks VALUES(?,?,?,?,?,?,?,?,?)",
                (
                    key,
                    integer(c["frame"], low=1),
                    integer(c["zone"], zones - 1),
                    member(c["mode"], MODES),
                    number(c["at"]),
                    integer(c["n"]),
                    maybe(c["actual"]),
                    maybe(c["reference"]),
                    member(
                        c["reason"],
                        (
                            "待复核",
                            "核对一致",
                            "远处漏检",
                            "遮挡漏检",
                            "重复框",
                            "误检背景",
                            "区域边界",
                            "切镜或模糊",
                            "过线存疑",
                            "其他",
                        ),
                    ),
                ),
            )
        return {"saved": True, "revision": rev}

    def handle(self, action, q):
        now = time.time_ns() // 1_000_000
        with self.db() as con:
            if action == "append":
                return self.append(con, q, now)
            if action == "profile":
                obj(q, "name settings")
                name = label(q["name"])
                con.execute("BEGIN IMMEDIATE")
                require(
                    con.execute("SELECT count(*) FROM profiles").fetchone()[0] < 100
                )
                con.execute(
                    "INSERT INTO profiles VALUES(?,?,?)",
                    (name, now, settings(q["settings"])),
                )
                return {"saved": True}
            if action == "list":
                obj(q, "day kind offset")
                offset = integer(q["offset"])
                kind = member(q["kind"], ("", *KINDS))
                day = q["day"]
                require(
                    type(day) is str
                    and (not day or date.fromisoformat(day).isoformat() == day)
                )
                sql = """SELECT id,created,updated,kind,mode,profile,duration,peak,incoming,outgoing,
                 (SELECT count(*) FROM events WHERE run=r.id) AS events,
                 (SELECT count(*) FROM checks WHERE run=r.id) AS checks
                 FROM runs r WHERE (?='' OR kind=?) AND (?='' OR date(created/1000,'unixepoch','localtime')=?)
                 ORDER BY created DESC,id DESC LIMIT 21 OFFSET ?"""
                rows = list(map(dict, con.execute(sql, (kind, kind, day, day, offset))))
                profiles = [
                    {"name": r["name"], "settings": json.loads(r["settings"])}
                    for r in con.execute(
                        "SELECT name,settings FROM profiles ORDER BY updated DESC"
                    )
                ]
                return {
                    "rows": rows[:20],
                    "more": len(rows) > 20,
                    "profiles": profiles,
                    "schema": 2,
                }
            if action == "detail":
                obj(q, "id offset")
                key = run_id(q["id"])
                offset = integer(q["offset"])
                con.execute("BEGIN")
                run = con.execute("SELECT * FROM runs WHERE id=?", (key,)).fetchone()
                require(run is not None)
                meta = dict(run)
                meta["settings"] = json.loads(meta["settings"])
                data = {"run": meta}
                for table, order in (
                    ("samples", "second DESC,zone"),
                    ("events", "number DESC"),
                    ("checks", "at DESC,frame,zone,mode"),
                ):
                    data[table] = list(
                        map(
                            dict,
                            con.execute(
                                f"SELECT * FROM {table} WHERE run=? ORDER BY {order} LIMIT 101 OFFSET ?",
                                (key, offset),
                            ),
                        )
                    )
                return data
            if action == "forget":
                obj(q, "id revision")
                deleted = con.execute(
                    "DELETE FROM runs WHERE id=? AND revision=?",
                    (run_id(q["id"]), integer(q["revision"], low=1)),
                )
                return {"deleted": deleted.rowcount == 1}
            if action == "remove-profile":
                obj(q, "name")
                return {
                    "deleted": con.execute(
                        "DELETE FROM profiles WHERE name=?", (label(q["name"]),)
                    ).rowcount
                    == 1
                }
            raise ValueError("Unknown archive operation")
