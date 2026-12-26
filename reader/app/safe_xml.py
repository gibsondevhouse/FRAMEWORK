"""Hardened stdlib XML parsing and size-capped ZIP member reads (SEC-006).

Uses `xml.parsers.expat` directly (because CPython's C-accelerated
`ET.XMLParser` does not expose `.parser`) so DTDs, entity declarations,
unparsed entities, and external entity references are rejected immediately
before Expat can expand them.
"""
from __future__ import annotations

import hashlib
import os
import xml.etree.ElementTree as ET
import xml.parsers.expat as expat
import zipfile
from collections import deque
from collections.abc import Iterator, Sequence
from typing import IO

_CHUNK_BYTES = 64 * 1024


class UnsafeXMLError(ET.ParseError):
    """Raised when XML contains a forbidden DTD or entity construct."""


class ArchiveLimitError(ValueError):
    """Raised when a ZIP member exceeds its allowed decompressed size."""


def _reject_doctype(name: str, system_id: str | None, public_id: str | None, has_internal_subset: int) -> None:
    raise UnsafeXMLError(f"XML DOCTYPE declaration is forbidden: {name!r}")


def _reject_entity(*_args: object) -> None:
    raise UnsafeXMLError("XML entity declaration is forbidden")


def _reject_unparsed_entity(*_args: object) -> None:
    raise UnsafeXMLError("XML unparsed entity declaration is forbidden")


def _reject_external_entity(*_args: object) -> int:
    raise UnsafeXMLError("XML external entity reference is forbidden")


def _fix_ns(name: str) -> str:
    """Convert Expat's `uri}local` namespace tag form into ElementTree's `{uri}local`."""
    if "}" in name:
        return "{" + name
    return name


def _new_expat_parser(*, encoding: str | None = None) -> expat.XMLParserType:
    parser = expat.ParserCreate(encoding=encoding, namespace_separator="}")
    parser.buffer_text = True
    parser.SetParamEntityParsing(expat.XML_PARAM_ENTITY_PARSING_NEVER)
    parser.StartDoctypeDeclHandler = _reject_doctype
    parser.EntityDeclHandler = _reject_entity
    parser.UnparsedEntityDeclHandler = _reject_unparsed_entity
    parser.ExternalEntityRefHandler = _reject_external_entity
    return parser


def _wrap_expat_error(exc: expat.ExpatError) -> ET.ParseError:
    err = ET.ParseError(str(exc))
    err.code = exc.code
    err.position = (exc.lineno, exc.offset)
    return err


def _feed_builder(
    parser: expat.XMLParserType,
    builder: ET.TreeBuilder,
    *,
    events: deque[tuple[str, ET.Element]] | None = None,
    emit_start: bool = False,
    emit_end: bool = False,
) -> None:
    def on_start(tag: str, attrib: dict[str, str]) -> None:
        fixed_attrib = {_fix_ns(k): v for k, v in attrib.items()} if any("}" in k for k in attrib) else attrib
        elem = builder.start(_fix_ns(tag), fixed_attrib)
        if events is not None and emit_start:
            events.append(("start", elem))

    def on_end(tag: str) -> None:
        elem = builder.end(_fix_ns(tag))
        if events is not None and emit_end:
            events.append(("end", elem))

    parser.StartElementHandler = on_start
    parser.EndElementHandler = on_end
    parser.CharacterDataHandler = builder.data


def fromstring(data: bytes | str) -> ET.Element:
    """Parse an XML string/bytes safely with DTDs and entities forbidden."""
    raw = data.encode("utf-8") if isinstance(data, str) else data
    builder = ET.TreeBuilder()
    parser = _new_expat_parser()
    _feed_builder(parser, builder)
    try:
        parser.Parse(raw, True)
    except UnsafeXMLError:
        raise
    except expat.ExpatError as exc:
        raise _wrap_expat_error(exc) from None
    return builder.close()


def iterparse(
    source: str | os.PathLike[str] | IO[bytes],
    events: Sequence[str] = ("end",),
) -> Iterator[tuple[str, ET.Element]]:
    """Incrementally parse XML safely with DTDs and entities forbidden.

    Supports `"start"` and `"end"` events, yielding `(event, element)` pairs
    compatible with `xml.etree.ElementTree.iterparse`.
    """
    unsupported = set(events) - {"start", "end"}
    if unsupported:
        raise ValueError(f"Unsupported iterparse events: {sorted(unsupported)}")
    emit_start = "start" in events
    emit_end = "end" in events

    def _gen() -> Iterator[tuple[str, ET.Element]]:
        builder = ET.TreeBuilder()
        parser = _new_expat_parser()
        queue: deque[tuple[str, ET.Element]] = deque()
        _feed_builder(parser, builder, events=queue, emit_start=emit_start, emit_end=emit_end)

        close_after = False
        if isinstance(source, (str, os.PathLike)):
            fh: IO[bytes] = open(source, "rb")
            close_after = True
        else:
            fh = source
        try:
            while True:
                chunk = fh.read(_CHUNK_BYTES)
                try:
                    if not chunk:
                        parser.Parse(b"", True)
                        break
                    parser.Parse(chunk, False)
                except UnsafeXMLError:
                    raise
                except expat.ExpatError as exc:
                    raise _wrap_expat_error(exc) from None
                while queue:
                    yield queue.popleft()
            while queue:
                yield queue.popleft()
            builder.close()
        finally:
            if close_after:
                fh.close()

    return _gen()


def read_zip_member(
    zf: zipfile.ZipFile,
    member: zipfile.ZipInfo | str,
    *,
    max_bytes: int,
) -> bytes:
    """Read a ZIP member into memory, aborting if it exceeds `max_bytes`.

    Checks the declared header size first as a fast rejection, then enforces
    the limit against actual decompressed bytes streamed from the archive.
    """
    info = member if isinstance(member, zipfile.ZipInfo) else zf.getinfo(member)
    if info.file_size > max_bytes:
        raise ArchiveLimitError(
            f"{info.filename} exceeds max size ({info.file_size} > {max_bytes} bytes)"
        )
    buf = bytearray()
    with zf.open(info) as src:
        while True:
            chunk = src.read(_CHUNK_BYTES)
            if not chunk:
                break
            buf += chunk
            if len(buf) > max_bytes:
                raise ArchiveLimitError(
                    f"{info.filename} exceeded max size ({max_bytes} bytes) while reading"
                )
    return bytes(buf)


def extract_zip_member(
    zf: zipfile.ZipFile,
    member: zipfile.ZipInfo | str,
    dest: os.PathLike[str] | str,
    *,
    max_bytes: int,
) -> str:
    """Stream a ZIP member to `dest` with a decompressed-byte cap; return SHA-256 hex."""
    info = member if isinstance(member, zipfile.ZipInfo) else zf.getinfo(member)
    if info.file_size > max_bytes:
        raise ArchiveLimitError(
            f"{info.filename} exceeds max size ({info.file_size} > {max_bytes} bytes)"
        )
    digest = hashlib.sha256()
    written = 0
    with zf.open(info) as src, open(dest, "wb") as out:
        while True:
            chunk = src.read(_CHUNK_BYTES)
            if not chunk:
                break
            written += len(chunk)
            if written > max_bytes:
                raise ArchiveLimitError(
                    f"{info.filename} exceeded max size ({max_bytes} bytes) while extracting"
                )
            digest.update(chunk)
            out.write(chunk)
    return digest.hexdigest()
