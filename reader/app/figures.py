"""Offline cache and upright orientation metadata for regulatory figures (`figures.sqlite3`).

eCFR XML names figures after their Federal Register graphic id (e.g. `/graphics/er08ja26.000.gif`).
Those figures are fetched once into `data/figures.sqlite3` as PNG/GIF bytes with orientation
metadata (`rotation` = 0 or 90 degrees clockwise for upright display on broadside pages) so
sections read completely offline with zero external requests.

CLI (run from `reader/`):
    python -m app.figures --status
    python -m app.figures --reanalyze
    python -m app.figures --title 29
    python -m app.figures --title 29 --section 1910.1200
    python -m app.figures --all
"""
from __future__ import annotations

import argparse
import hashlib
import html
import json
import logging
import re
import sqlite3
import struct
import sys
import threading
import zlib
from concurrent.futures import ThreadPoolExecutor, as_completed
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator

import httpx

from . import config, migrate

SCHEMA_VERSION = 1
WRITE_LOCK = threading.RLock()
USER_AGENT = "FRAMEWORK-ComplianceReader/1.0 (local-reader)"
MAX_FIGURE_BYTES = 15 * 1024 * 1024

SCHEMA = """
CREATE TABLE IF NOT EXISTS figures (
    id TEXT PRIMARY KEY,                -- canonical key, e.g. ER20MY24.234 or ecfr-51-855.eps.gif
    data BLOB NOT NULL,                 -- raw PNG/GIF bytes
    content_type TEXT NOT NULL,         -- image/png | image/gif
    width INTEGER NOT NULL DEFAULT 0,
    height INTEGER NOT NULL DEFAULT 0,
    rotation INTEGER NOT NULL DEFAULT 0, -- clockwise degrees for upright display (0 or 90)
    sha256 TEXT NOT NULL,
    byte_len INTEGER NOT NULL,
    source_url TEXT NOT NULL,
    fetched_at TEXT NOT NULL
);
"""

_FIG_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{1,80}\Z")
_ANCHOR_ID_RE = re.compile(r"^[A-Za-z][A-Za-z0-9._-]{0,63}\Z")
_FR_ID_CORE = r"[A-Za-z]{2}\d{2}[A-Za-z]{2}\d{2}[A-Za-z0-9]{0,4}\.\d{3}[A-Za-z]?"
_FR_IMG_RE = re.compile(rf"^/graphics/({_FR_ID_CORE})\.gif$", re.IGNORECASE)
_FR_URL_RE = re.compile(rf"^https://img\.federalregister\.gov/({_FR_ID_CORE})/", re.IGNORECASE)
_XML_IMG_SRC_RE = re.compile(r'<img\b[^>]*\bsrc="([^"]+)"', re.IGNORECASE)
_FR_GRAPHIC_LINK_RE = re.compile(
    r'<a\b([^>]*\bclass="[^"]*\bdocument-graphic-link\b[^"]*"[^>]*)>(.*?)</a>',
    re.IGNORECASE | re.DOTALL,
)
_FR_IMG_TAG_RE = re.compile(
    r'<img\b[^>]*\bsrc="(https://img\.federalregister\.gov/[^"]+)"[^>]*>',
    re.IGNORECASE,
)
_ATTR_HREF_RE = re.compile(r'\bhref="([^"]+)"', re.IGNORECASE)
_ATTR_ID_RE = re.compile(r'\bid="([^"]+)"', re.IGNORECASE)
_PNG_SIG = b"\x89PNG\r\n\x1a\n"

FIGURES_JOB_TITLE = 5000
JOB_KINDS = ("figures-sync",)
_coverage_lock = threading.Lock()
_coverage_cache: tuple[tuple, set[str], int] | None = None

logger = logging.getLogger("framework.figures")


@dataclass(frozen=True)
class FigureSpec:
    fig_id: str
    remote_show: str
    remote_full: str
    download_urls: tuple[str, ...]


def db_path() -> Path:
    return config.DATA_DIR / "figures.sqlite3"


def valid_figure_id(fig_id: str) -> bool:
    return bool(_FIG_ID_RE.match(fig_id or "")) and ".." not in fig_id


def figure_spec(raw_src: str) -> FigureSpec | None:
    """Map an eCFR XML `<img src=...>` or Federal Register URL to a canonical `FigureSpec`."""
    src = (raw_src or "").strip()
    if not src:
        return None
    m = _FR_IMG_RE.match(src)
    if m:
        name = m.group(1).upper()
        base = f"https://img.federalregister.gov/{name}/{name}"
        large = base + "_large.png"
        orig = base + "_original_size.png"
        return FigureSpec(fig_id=name, remote_show=large, remote_full=orig, download_urls=(orig, large))
    mu = _FR_URL_RE.match(src)
    if mu:
        name = mu.group(1).upper()
        base = f"https://img.federalregister.gov/{name}/{name}"
        large = base + "_large.png"
        orig = base + "_original_size.png"
        return FigureSpec(fig_id=name, remote_show=large, remote_full=orig, download_urls=(orig, large))
    if src.startswith("/graphics/"):
        raw_name = src[len("/graphics/"):].strip()
        clean = re.sub(r"[^A-Za-z0-9._-]+", "-", raw_name).strip("-.")
        if not clean:
            return None
        fid = f"ecfr-{clean}"[:80]
        if not valid_figure_id(fid):
            return None
        url = "https://www.ecfr.gov" + src
        return FigureSpec(fig_id=fid, remote_show=url, remote_full=url, download_urls=(url,))
    return None


def spec_from_id(fig_id: str) -> FigureSpec | None:
    """Reconstruct a `FigureSpec` from a canonical figure id (FR id or `ecfr-*`)."""
    fid = (fig_id or "").strip()
    if not valid_figure_id(fid):
        return None
    if fid.startswith("ecfr-"):
        return figure_spec(f"/graphics/{fid[len('ecfr-'):]}")
    return figure_spec(f"/graphics/{fid}.gif")


def render_figure_html(raw_src: str, *, anchor_id: str | None = None) -> str:
    """Render an eCFR or Federal Register figure as cached-local or uncached-remote HTML."""
    id_attr = f' id="{html.escape(anchor_id)}"' if anchor_id and _ANCHOR_ID_RE.fullmatch(anchor_id) else ""
    spec = figure_spec(raw_src)
    if spec is not None:
        meta = cached_meta(spec.fig_id)
        if meta is not None:
            local_url = f"/api/figures/{html.escape(spec.fig_id)}"
            rot_attr = ' data-fig-rot="90"' if int(meta.get("rotation") or 0) == 90 else ""
            return (
                f'<a class="reg-figure is-cached"{id_attr} href="{local_url}" target="_blank" rel="noopener noreferrer"'
                f' data-fig-id="{html.escape(spec.fig_id)}"{rot_attr}'
                f' title="Open full-size figure"><img class="reg-img" loading="lazy" decoding="async"'
                f' alt="Figure" src="{local_url}"></a>'
            )
        show, full = spec.remote_show, spec.remote_full
        uncached_attr = f' data-uncached-fig="{html.escape(spec.fig_id)}"'
        note_attr = f' data-fig-note="{html.escape(spec.fig_id)}"'
        return (
            f'<a class="reg-figure"{id_attr} href="{html.escape(full)}" target="_blank" rel="noopener noreferrer"'
            f'{uncached_attr} title="Open full-size figure"><img class="reg-img" loading="lazy" decoding="async"'
            f' alt="Figure" src="{html.escape(show)}"></a>'
            f'<span class="reg-figure-note"{note_attr}>Figure hosted at FederalRegister.gov — not cached offline</span>'
        )
    src = (raw_src or "").strip()
    if src.startswith("https://"):
        return (
            f'<a class="reg-figure"{id_attr} href="{html.escape(src)}" target="_blank" rel="noopener noreferrer"'
            f' title="Open full-size figure"><img class="reg-img" loading="lazy" decoding="async"'
            f' alt="Figure" src="{html.escape(src)}"></a>'
            f'<span class="reg-figure-note">Figure hosted at FederalRegister.gov — not cached offline</span>'
        )
    return ""


def specs_from_fr_html(body_html: str) -> list[FigureSpec]:
    """Extract unique `FigureSpec`s referenced by Federal Register preamble HTML."""
    text = body_html or ""
    out: dict[str, FigureSpec] = {}
    for m in _FR_GRAPHIC_LINK_RE.finditer(text):
        hm = _ATTR_HREF_RE.search(m.group(1))
        if not hm:
            continue
        spec = figure_spec(html.unescape(hm.group(1)))
        if spec is not None and spec.fig_id not in out:
            out[spec.fig_id] = spec
    for m in _FR_IMG_TAG_RE.finditer(text):
        spec = figure_spec(html.unescape(m.group(1)))
        if spec is not None and spec.fig_id not in out:
            out[spec.fig_id] = spec
    return list(out.values())


def rewrite_fr_body_figures(body_html: str) -> str:
    """Rewrite FR preamble graphic anchors and standalone FR `<img>` tags into `.reg-figure` markup."""
    text = body_html or ""
    if not text or ("document-graphic-link" not in text and "img.federalregister.gov" not in text):
        return text

    def _replace_link(m: re.Match[str]) -> str:
        attrs = m.group(1)
        hm = _ATTR_HREF_RE.search(attrs)
        if not hm:
            return m.group(0)
        href = html.unescape(hm.group(1))
        spec = figure_spec(href)
        if spec is None:
            return m.group(0)
        im = _ATTR_ID_RE.search(attrs)
        anchor_id = html.unescape(im.group(1)) if im else None
        rendered = render_figure_html(href, anchor_id=anchor_id)
        return rendered or m.group(0)

    def _replace_img(m: re.Match[str]) -> str:
        src = html.unescape(m.group(1))
        rendered = render_figure_html(src)
        return rendered or m.group(0)

    # First replace `.document-graphic-link` anchors (including previously stripped empty anchors).
    rewritten = _FR_GRAPHIC_LINK_RE.sub(_replace_link, text)
    # Then wrap any standalone `<img src="https://img.federalregister.gov/...">` not already inside `.reg-figure`.
    parts = re.split(r'(<a\b[^>]*\bclass="[^"]*\breg-figure\b[^"]*"[^>]*>.*?</a>)', rewritten, flags=re.IGNORECASE | re.DOTALL)
    for i in range(0, len(parts), 2):
        if "img.federalregister.gov" in parts[i]:
            parts[i] = _FR_IMG_TAG_RE.sub(_replace_img, parts[i])
    return "".join(parts)


def _now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def _paeth(a: int, b: int, c: int) -> int:
    p = a + b - c
    pa = abs(p - a)
    pb = abs(p - b)
    pc = abs(p - c)
    if pa <= pb and pa <= pc:
        return a
    if pb <= pc:
        return b
    return c


_ZERO_BITS = tuple(8 - i.bit_count() for i in range(256))


def _detect_png_rotation(
    data: bytes,
    width: int,
    height: int,
    bit_depth: int,
    color_type: int,
    interlace: int,
) -> int:
    """Detect Federal Register broadside pages printed 90° counterclockwise (pure stdlib).

    Sideways horizontal text reads vertically in the PNG buffer: column-to-column ink
    projection variance (`col_diff`) sharply exceeds row-to-row variance (`row_diff`),
    and horizontal pixel transitions (`h_trans`) exceed vertical transitions (`v_trans`).
    Supports 1/2/4/8/16-bit non-interlaced PNGs (most Federal Register broadside tables
    are 1-bit monochrome).
    """
    if (
        bit_depth not in (1, 2, 4, 8, 16)
        or interlace != 0
        or color_type not in (0, 2, 3, 4, 6)
        or width <= 0
        or height <= 0
        or height <= int(width * 1.25)
        or height < 300
    ):
        return 0
    try:
        pos = 8
        idat_parts: list[bytes] = []
        palette: list[tuple[int, int, int]] | None = None
        trns: bytes = b""
        while pos + 8 <= len(data):
            length, ctype = struct.unpack(">I4s", data[pos:pos + 8])
            pos += 8
            if pos + length + 4 > len(data):
                break
            chunk = data[pos:pos + length]
            pos += length + 4
            if ctype == b"IDAT":
                idat_parts.append(chunk)
            elif ctype == b"PLTE":
                palette = [
                    (chunk[i], chunk[i + 1], chunk[i + 2])
                    for i in range(0, len(chunk) - (len(chunk) % 3), 3)
                ]
            elif ctype == b"tRNS":
                trns = chunk
            elif ctype == b"IEND":
                break
        if not idat_parts:
            return 0
        channels = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}[color_type]
        bits_pp = channels * bit_depth
        stride = (width * bits_pp + 7) // 8
        bpp = max(1, bits_pp // 8)
        raw = zlib.decompress(b"".join(idat_parts))
        if len(raw) < height * (stride + 1):
            return 0

        # Box-average down to <= 360px along the longest axis so 1-bit strokes aren't aliased away.
        block = max(1, (max(width, height) + 359) // 360)
        ws = (width + block - 1) // block
        hs = (height + block - 1) // block
        if ws < 2 or hs < 2:
            return 0
        acc = [0] * (ws * hs)
        cnt = [0] * (ws * hs)

        prev = bytearray(stride)
        cur = bytearray(stride)
        offset = 0
        is_1bit_gray = color_type == 0 and bit_depth == 1
        zero_bits = _ZERO_BITS
        ch_bytes = 2 if bit_depth == 16 else 1
        sub_mask = (1 << bit_depth) - 1
        sub_scale = 255 // sub_mask if bit_depth < 8 else 1
        # Sample every 2nd row inside very large blocks to keep pure-Python decoding brisk.
        row_step = 2 if block >= 6 else 1
        for y in range(height):
            filt = raw[offset]
            offset += 1
            row = raw[offset:offset + stride]
            offset += stride
            if filt == 0:
                cur[:] = row
            elif filt == 1:
                for i in range(stride):
                    left = cur[i - bpp] if i >= bpp else 0
                    cur[i] = (row[i] + left) & 0xFF
            elif filt == 2:
                for i in range(stride):
                    cur[i] = (row[i] + prev[i]) & 0xFF
            elif filt == 3:
                for i in range(stride):
                    left = cur[i - bpp] if i >= bpp else 0
                    cur[i] = (row[i] + ((left + prev[i]) >> 1)) & 0xFF
            elif filt == 4:
                for i in range(stride):
                    left = cur[i - bpp] if i >= bpp else 0
                    up = prev[i]
                    ul = prev[i - bpp] if i >= bpp else 0
                    cur[i] = (row[i] + _paeth(left, up, ul)) & 0xFF
            else:
                return 0
            if y % row_step == 0:
                base_out = (y // block) * ws
                if is_1bit_gray:
                    x = 0
                    byte_idx = 0
                    while x < width:
                        bx = x // block
                        cell = base_out + bx
                        cell_end = min(width, (bx + 1) * block)
                        while x + 8 <= cell_end and (x & 7) == 0:
                            acc[cell] += zero_bits[cur[byte_idx]]
                            cnt[cell] += 8
                            x += 8
                            byte_idx += 1
                        if x < cell_end:
                            bval = cur[byte_idx]
                            bit_pos = x & 7
                            take = min(8 - bit_pos, cell_end - x)
                            dark = 0
                            for k in range(take):
                                if not ((bval >> (7 - bit_pos - k)) & 1):
                                    dark += 1
                            acc[cell] += dark
                            cnt[cell] += take
                            x += take
                            if (x & 7) == 0:
                                byte_idx += 1
                elif bit_depth < 8:
                    ppb = 8 // bit_depth
                    for x in range(width):
                        bval = cur[x // ppb]
                        shift = (ppb - 1 - (x % ppb)) * bit_depth
                        sample = (bval >> shift) & sub_mask
                        if color_type == 0:
                            lum = sample * sub_scale
                        else:  # color_type == 3 (indexed)
                            if palette and sample < len(palette):
                                r, g, b = palette[sample]
                                l0 = (r * 299 + g * 587 + b * 114) // 1000
                            else:
                                l0 = 255
                            a = trns[sample] if sample < len(trns) else 255
                            lum = (l0 * a + 255 * (255 - a)) // 255
                        cell = base_out + (x // block)
                        cnt[cell] += 1
                        if lum < 200:
                            acc[cell] += 1
                else:
                    for x in range(width):
                        px_i = x * bpp
                        if color_type == 0:
                            lum = cur[px_i]
                        elif color_type == 4:
                            g, a = cur[px_i], cur[px_i + ch_bytes]
                            lum = (g * a + 255 * (255 - a)) // 255
                        elif color_type == 2:
                            r = cur[px_i]
                            g = cur[px_i + ch_bytes]
                            b = cur[px_i + 2 * ch_bytes]
                            lum = (r * 299 + g * 587 + b * 114) // 1000
                        elif color_type == 6:
                            r = cur[px_i]
                            g = cur[px_i + ch_bytes]
                            b = cur[px_i + 2 * ch_bytes]
                            a = cur[px_i + 3 * ch_bytes]
                            l0 = (r * 299 + g * 587 + b * 114) // 1000
                            lum = (l0 * a + 255 * (255 - a)) // 255
                        else:  # color_type == 3 (8-bit indexed)
                            idx = cur[px_i]
                            if palette and idx < len(palette):
                                r, g, b = palette[idx]
                                l0 = (r * 299 + g * 587 + b * 114) // 1000
                            else:
                                l0 = 255
                            a = trns[idx] if idx < len(trns) else 255
                            lum = (l0 * a + 255 * (255 - a)) // 255
                        cell = base_out + (x // block)
                        cnt[cell] += 1
                        if lum < 200:
                            acc[cell] += 1
            prev, cur = cur, prev

        ink = bytearray(ws * hs)
        for i in range(ws * hs):
            if cnt[i] and acc[i] * 100 >= cnt[i] * 12:
                ink[i] = 1
        row_counts = [sum(ink[y * ws:(y + 1) * ws]) / ws for y in range(hs)]
        col_counts = [sum(ink[y * ws + x] for y in range(hs)) / hs for x in range(ws)]
        row_diff = sum(abs(row_counts[i + 1] - row_counts[i]) for i in range(hs - 1)) / (hs - 1)
        col_diff = sum(abs(col_counts[i + 1] - col_counts[i]) for i in range(ws - 1)) / (ws - 1)
        h_trans = sum(
            1 for y in range(hs) for x in range(ws - 1) if ink[y * ws + x] != ink[y * ws + x + 1]
        ) / (ws * hs)
        v_trans = sum(
            1 for y in range(hs - 1) for x in range(ws) if ink[y * ws + x] != ink[(y + 1) * ws + x]
        ) / (ws * hs)
        if col_diff > row_diff * 1.8 and h_trans > v_trans * 1.25:
            return 90
        return 0
    except (zlib.error, struct.error, IndexError, ValueError):
        return 0


def analyze_image_bytes(data: bytes) -> tuple[str, int, int, int]:
    """Return `(content_type, width, height, rotation)` for PNG or GIF bytes."""
    if data.startswith(_PNG_SIG) and len(data) >= 29 and data[12:16] == b"IHDR":
        width, height, bit_depth, color_type, _comp, _filt, interlace = struct.unpack(">IIBBBBB", data[16:29])
        rot = _detect_png_rotation(data, width, height, bit_depth, color_type, interlace)
        return "image/png", int(width), int(height), rot
    if data[:6] in (b"GIF87a", b"GIF89a") and len(data) >= 10:
        width, height = struct.unpack("<HH", data[6:10])
        return "image/gif", int(width), int(height), 0
    return "application/octet-stream", 0, 0, 0


def connect(readonly: bool = False, path: Path | None = None) -> sqlite3.Connection | None:
    p = Path(path) if path is not None else db_path()
    if readonly:
        if not migrate.readable_store(p):
            return None
        try:
            con = sqlite3.connect(f"{p.resolve().as_uri()}?mode=ro", uri=True, timeout=5.0)
            con.row_factory = sqlite3.Row
            con.execute("PRAGMA query_only=ON")
            con.execute("PRAGMA busy_timeout=5000")
            return con
        except sqlite3.Error:
            return None
    p.parent.mkdir(parents=True, exist_ok=True)
    if p.exists():
        migrate.ensure("figures", p)
    con = sqlite3.connect(p, timeout=15.0)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA busy_timeout=15000")
    con.execute("PRAGMA journal_mode=WAL")
    migrate.init(con, "figures")
    return con


@contextmanager
def read_con(path: Path | None = None) -> Iterator[sqlite3.Connection | None]:
    con = connect(readonly=True, path=path)
    try:
        yield con
    finally:
        if con is not None:
            con.close()


@contextmanager
def write_con(path: Path | None = None) -> Iterator[sqlite3.Connection]:
    with WRITE_LOCK:
        con = connect(readonly=False, path=path)
        assert con is not None
        try:
            yield con
        finally:
            con.close()


def cached_meta(fig_id: str, path: Path | None = None) -> dict | None:
    """Metadata dict for a cached figure (without the image BLOB), or None."""
    if not valid_figure_id(fig_id):
        return None
    with read_con(path) as con:
        if con is None:
            return None
        try:
            row = con.execute(
                "SELECT id, content_type, width, height, rotation, sha256, byte_len, source_url, fetched_at"
                " FROM figures WHERE id = ?",
                (fig_id,),
            ).fetchone()
        except sqlite3.Error:
            return None
        return dict(row) if row is not None else None


def get_figure(fig_id: str, path: Path | None = None) -> dict | None:
    """Full row (including raw `data` BLOB) for a cached figure, or None."""
    if not valid_figure_id(fig_id):
        return None
    with read_con(path) as con:
        if con is None:
            return None
        try:
            row = con.execute(
                "SELECT id, data, content_type, width, height, rotation, sha256, byte_len, source_url, fetched_at"
                " FROM figures WHERE id = ?",
                (fig_id,),
            ).fetchone()
        except sqlite3.Error:
            return None
        return dict(row) if row is not None else None


def cached_ids(ids: set[str] | None = None, path: Path | None = None) -> set[str]:
    with read_con(path) as con:
        if con is None:
            return set()
        try:
            if ids is None:
                return {str(r[0]) for r in con.execute("SELECT id FROM figures").fetchall()}
            if not ids:
                return set()
            items = sorted(ids)
            out: set[str] = set()
            for i in range(0, len(items), 400):
                batch = items[i:i + 400]
                placeholders = ",".join("?" for _ in batch)
                rows = con.execute(f"SELECT id FROM figures WHERE id IN ({placeholders})", batch).fetchall()
                out.update(str(r[0]) for r in rows)
            return out
        except sqlite3.Error:
            return set()


def put_figure(
    fig_id: str,
    data: bytes,
    source_url: str,
    *,
    content_type: str | None = None,
    rotation: int | None = None,
    path: Path | None = None,
) -> dict:
    """Store (or replace) one figure with sha256, dimensions, and upright rotation metadata."""
    if not valid_figure_id(fig_id):
        raise ValueError("Invalid figure id")
    detected_ct, width, height, detected_rot = analyze_image_bytes(data)
    ct = content_type or detected_ct
    rot = detected_rot if rotation is None else (90 if rotation == 90 else 0)
    digest = hashlib.sha256(data).hexdigest()
    fetched_at = _now_iso()
    with write_con(path) as con:
        con.execute(
            "INSERT OR REPLACE INTO figures"
            " (id, data, content_type, width, height, rotation, sha256, byte_len, source_url, fetched_at)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (fig_id, data, ct, width, height, rot, digest, len(data), source_url, fetched_at),
        )
        con.commit()
    return {
        "id": fig_id,
        "content_type": ct,
        "width": width,
        "height": height,
        "rotation": rot,
        "sha256": digest,
        "byte_len": len(data),
        "source_url": source_url,
        "fetched_at": fetched_at,
    }


def store_bytes(path: Path | None = None) -> int:
    p = Path(path) if path is not None else db_path()
    try:
        return p.stat().st_size if p.exists() else 0
    except OSError:
        return 0


def status(path: Path | None = None) -> dict:
    p = Path(path) if path is not None else db_path()
    b = store_bytes(p)
    with read_con(p) as con:
        if con is None:
            return {"installed": False, "count": 0, "rotated_count": 0, "bytes": 0}
        try:
            row = con.execute(
                "SELECT COUNT(*), SUM(CASE WHEN rotation = 90 THEN 1 ELSE 0 END), COALESCE(SUM(byte_len), 0)"
                " FROM figures"
            ).fetchone()
            return {
                "installed": True,
                "count": int(row[0] or 0),
                "rotated_count": int(row[1] or 0),
                "bytes": b,
                "payload_bytes": int(row[2] or 0),
            }
        except sqlite3.Error:
            return {"installed": False, "count": 0, "rotated_count": 0, "bytes": b}


def specs_from_xml(xml: str) -> list[FigureSpec]:
    out: dict[str, FigureSpec] = {}
    for m in _XML_IMG_SRC_RE.finditer(xml or ""):
        spec = figure_spec(m.group(1))
        if spec is not None and spec.fig_id not in out:
            out[spec.fig_id] = spec
    return list(out.values())


def collect_title_specs(
    title: int,
    *,
    section_id: str | None = None,
    part: str | None = None,
) -> list[FigureSpec]:
    """Collect unique `FigureSpec`s referenced by an installed CFR title (or section/part)."""
    from . import store
    out: dict[str, FigureSpec] = {}
    try:
        with store.read_db(title) as con:
            if section_id:
                rows = con.execute("SELECT xml FROM sections WHERE id = ?", (section_id,)).fetchall()
            elif part:
                rows = con.execute(
                    "SELECT xml FROM sections WHERE part = ? AND xml LIKE '%<img%'",
                    (part,),
                ).fetchall()
            else:
                rows = con.execute("SELECT xml FROM sections WHERE xml LIKE '%<img%'").fetchall()
    except (FileNotFoundError, sqlite3.Error):
        return []
    for (xml,) in rows:
        for spec in specs_from_xml(xml or ""):
            out.setdefault(spec.fig_id, spec)
    return list(out.values())


def _download_one(spec: FigureSpec, client: httpx.Client) -> tuple[bytes, str] | None:
    for url in spec.download_urls:
        try:
            r = client.get(url)
        except httpx.HTTPError:
            continue
        if r.status_code != 200:
            continue
        data = r.content
        if not data or len(data) > MAX_FIGURE_BYTES:
            continue
        ct, width, height, _ = analyze_image_bytes(data)
        if ct in ("image/png", "image/gif") and width > 0 and height > 0:
            return data, url
    return None


def cache_specs(
    specs: list[FigureSpec],
    *,
    client: httpx.Client | None = None,
    max_workers: int = 4,
    path: Path | None = None,
) -> dict:
    """Download any uncached figures in `specs` into `figures.sqlite3`. Never raises on network error."""
    unique: dict[str, FigureSpec] = {s.fig_id: s for s in specs}
    if not unique:
        return {"cached": 0, "already_cached": 0, "failed": 0, "figures": {}}

    have = cached_ids(set(unique), path=path)
    missing = [s for fid, s in unique.items() if fid not in have]
    result_map: dict[str, dict] = {}
    for fid in have:
        meta = cached_meta(fid, path=path)
        if meta is not None:
            result_map[fid] = {"url": f"/api/figures/{fid}", "rotation": int(meta["rotation"] or 0)}

    if not missing:
        return {"cached": 0, "already_cached": len(have), "failed": 0, "figures": result_map}

    cached_count = 0
    failed_count = 0
    owns_client = client is None
    http = client or httpx.Client(headers={"User-Agent": USER_AGENT}, timeout=20.0, follow_redirects=True)
    try:
        workers = max(1, min(max_workers, len(missing)))
        if workers == 1:
            downloaded = [(s, _download_one(s, http)) for s in missing]
        else:
            downloaded = []
            with ThreadPoolExecutor(max_workers=workers) as pool:
                fut_map = {pool.submit(_download_one, s, http): s for s in missing}
                for fut in as_completed(fut_map):
                    s = fut_map[fut]
                    try:
                        downloaded.append((s, fut.result()))
                    except (httpx.HTTPError, OSError, RuntimeError):
                        downloaded.append((s, None))
        for spec, payload in downloaded:
            if payload is None:
                failed_count += 1
                continue
            data, src_url = payload
            try:
                meta = put_figure(spec.fig_id, data, src_url, path=path)
            except (sqlite3.Error, OSError, ValueError):
                failed_count += 1
                continue
            cached_count += 1
            result_map[spec.fig_id] = {"url": f"/api/figures/{spec.fig_id}", "rotation": int(meta["rotation"] or 0)}
    finally:
        if owns_client:
            http.close()

    if cached_count > 0:
        from . import store
        store.clear_caches()

    return {
        "cached": cached_count,
        "already_cached": len(have),
        "failed": failed_count,
        "figures": result_map,
    }


def cache_for_title(
    title: int,
    *,
    section_id: str | None = None,
    part: str | None = None,
    client: httpx.Client | None = None,
    max_workers: int = 4,
    path: Path | None = None,
) -> dict:
    specs = collect_title_specs(title, section_id=section_id, part=part)
    return cache_specs(specs, client=client, max_workers=max_workers, path=path)


def _fr_body_specs() -> list[FigureSpec]:
    out: dict[str, FigureSpec] = {}
    from . import fr_store, news_store
    with news_store.read_con() as con:
        if con is not None:
            try:
                rows = con.execute(
                    "SELECT body_html FROM fr_bodies"
                    " WHERE body_html LIKE '%document-graphic-link%' OR body_html LIKE '%img.federalregister.gov%'"
                ).fetchall()
                for (body_html,) in rows:
                    for s in specs_from_fr_html(body_html or ""):
                        out.setdefault(s.fig_id, s)
            except sqlite3.Error:
                pass
    with fr_store.read_con() as con:
        if con is not None:
            try:
                rows = con.execute(
                    "SELECT content FROM document_bodies"
                    " WHERE format = 'html' AND (content LIKE '%document-graphic-link%' OR content LIKE '%img.federalregister.gov%')"
                ).fetchall()
                for (content,) in rows:
                    for s in specs_from_fr_html(content or ""):
                        out.setdefault(s.fig_id, s)
            except sqlite3.Error:
                pass
    return list(out.values())


def collect_all_installed_specs() -> list[FigureSpec]:
    """Collect unique `FigureSpec`s referenced by all installed CFR titles and cached FR bodies."""
    out: dict[str, FigureSpec] = {}
    for t in config.installed_titles():
        for s in collect_title_specs(t):
            out.setdefault(s.fig_id, s)
    for s in _fr_body_specs():
        out.setdefault(s.fig_id, s)
    return list(out.values())


def _safe_mtime_ns(p: Path) -> int:
    try:
        return p.stat().st_mtime_ns if p.exists() else 0
    except OSError:
        return 0


def coverage(path: Path | None = None) -> dict:
    """Referenced vs cached figure counts across installed CFR titles and stored FR HTML bodies."""
    global _coverage_cache
    from . import fr_store, news_store
    titles = tuple(config.installed_titles())
    sig = (
        str(config.DATA_DIR),
        tuple((t, _safe_mtime_ns(config.db_path(t))) for t in titles),
        _safe_mtime_ns(news_store.db_path()),
        _safe_mtime_ns(fr_store.db_path()),
    )
    with _coverage_lock:
        if _coverage_cache is not None and _coverage_cache[0] == sig:
            downloadable_ids, legacy_count = _coverage_cache[1], _coverage_cache[2]
        else:
            specs = collect_all_installed_specs()
            downloadable_ids = {s.fig_id for s in specs if not s.fig_id.startswith("ecfr-")}
            legacy_count = sum(1 for s in specs if s.fig_id.startswith("ecfr-"))
            _coverage_cache = (sig, downloadable_ids, legacy_count)
    have = cached_ids(downloadable_ids, path=path) if downloadable_ids else set()
    ref_total = len(downloadable_ids)
    cached_ref = len(have)
    return {
        "referenced_total": ref_total,
        "cached_referenced": cached_ref,
        "missing_referenced": max(0, ref_total - cached_ref),
        "legacy_count": legacy_count,
    }


def active_job() -> dict | None:
    """Return the active or queued `figures-sync` job from `library.queue`, or None."""
    from . import library
    snap = library.queue.snapshot()
    cur = snap.get("current")
    if cur and cur.get("kind") in JOB_KINDS:
        return cur
    for j in snap.get("queued") or []:
        if j.get("kind") in JOB_KINDS:
            return j
    return None


def submit_sync(title: int | None = None) -> dict:
    """Queue a cancellable background download of missing offline regulatory figures."""
    from . import library
    target = {"title": int(title)} if title is not None else None
    label = f"Title {int(title)} figures" if title is not None else "Offline regulatory figures"
    return library.queue.submit(FIGURES_JOB_TITLE, "figures-sync", target, label)


def run_job(job: dict, report) -> None:
    """Entry point for `library.run_job` when `job['kind']` is `figures-sync`."""
    target = job.get("target") or {}
    t_num = target.get("title")
    if t_num is not None:
        all_specs = collect_title_specs(int(t_num))
    else:
        all_specs = collect_all_installed_specs()
    downloadable = [s for s in all_specs if not s.fig_id.startswith("ecfr-")]
    have = cached_ids({s.fig_id for s in downloadable})
    missing = [s for s in downloadable if s.fig_id not in have]
    if not missing:
        report("Already installed", 1, 1)
        return
    total = len(missing)
    done = 0
    report("Downloading figures", 0, total)
    http = httpx.Client(headers={"User-Agent": USER_AGENT}, timeout=20.0, follow_redirects=True)
    try:
        chunk_size = 24
        for i in range(0, total, chunk_size):
            batch = missing[i:i + chunk_size]
            cache_specs(batch, client=http, max_workers=6)
            done = min(total, i + len(batch))
            report("Downloading figures", done, total)
    finally:
        http.close()


def cache_all_installed(*, client: httpx.Client | None = None, max_workers: int = 4) -> dict:
    totals = {"cached": 0, "already_cached": 0, "failed": 0, "titles": 0}
    seen_specs: dict[str, FigureSpec] = {}
    for t in config.installed_titles():
        totals["titles"] += 1
        for s in collect_title_specs(t):
            seen_specs.setdefault(s.fig_id, s)
    for s in _fr_body_specs():
        seen_specs.setdefault(s.fig_id, s)
    res = cache_specs(list(seen_specs.values()), client=client, max_workers=max_workers)
    totals["cached"] = int(res["cached"])
    totals["already_cached"] = int(res["already_cached"])
    totals["failed"] = int(res["failed"])
    return totals


def reanalyze_rotations(path: Path | None = None) -> dict:
    """Re-run `analyze_image_bytes` on every cached figure and update `width`/`height`/`rotation` in place."""
    p = Path(path) if path is not None else db_path()
    if not p.exists():
        return {"scanned": 0, "updated": 0, "rotated_count": 0}
    updates: list[tuple[int, int, int, str]] = []
    scanned = 0
    rotated_count = 0
    with read_con(p) as con:
        if con is None:
            return {"scanned": 0, "updated": 0, "rotated_count": 0}
        ids = [str(r[0]) for r in con.execute("SELECT id FROM figures ORDER BY id").fetchall()]
        for fid in ids:
            row = con.execute(
                "SELECT id, data, width, height, rotation FROM figures WHERE id = ?",
                (fid,),
            ).fetchone()
            if row is None:
                continue
            scanned += 1
            _ct, w, h, rot = analyze_image_bytes(bytes(row["data"]))
            if rot == 90:
                rotated_count += 1
            if w != int(row["width"] or 0) or h != int(row["height"] or 0) or rot != int(row["rotation"] or 0):
                updates.append((w, h, rot, fid))
    if updates:
        with write_con(p) as con:
            con.executemany("UPDATE figures SET width = ?, height = ?, rotation = ? WHERE id = ?", updates)
            con.commit()
        from . import store
        store.clear_caches()
    return {"scanned": scanned, "updated": len(updates), "rotated_count": rotated_count}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Download and cache CFR regulatory figures for offline reading.")
    parser.add_argument("--title", type=int, help="Cache figures for one installed CFR title.")
    parser.add_argument("--section", help="Limit --title to one section id (e.g. 1910.1200).")
    parser.add_argument("--part", help="Limit --title to one part (e.g. 1910).")
    parser.add_argument("--all", action="store_true", help="Cache figures across all installed CFR titles.")
    parser.add_argument("--workers", type=int, default=4, help="Concurrent downloads (default: 4).")
    parser.add_argument("--reanalyze", action="store_true", help="Re-detect width/height/rotation for cached figures.")
    parser.add_argument("--status", action="store_true", help="Show cache status and exit.")
    args = parser.parse_args(argv)

    if args.status:
        print(json.dumps(status(), indent=2))
        return 0
    if args.reanalyze:
        print(json.dumps(reanalyze_rotations(), indent=2))
        return 0
    if args.all:
        res = cache_all_installed(max_workers=args.workers)
        print(json.dumps(res, indent=2))
        return 0
    if args.title:
        res = cache_for_title(args.title, section_id=args.section, part=args.part, max_workers=args.workers)
        print(json.dumps({k: v for k, v in res.items() if k != "figures"}, indent=2))
        return 0
    parser.print_help()
    return 1


if __name__ == "__main__":
    sys.exit(main())
