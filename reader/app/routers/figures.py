"""Offline regulatory figure routes (`/api/figures/*`)."""
from __future__ import annotations

import asyncio

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field

from .. import figures

router = APIRouter(prefix="/api/figures", tags=["figures"])


class CacheFiguresRequest(BaseModel):
    title: int | None = Field(default=None, ge=1, le=50)
    section_id: str | None = Field(default=None, max_length=64)
    part: str | None = Field(default=None, max_length=32)
    ids: list[str] | None = Field(default=None, max_length=200)
    all_installed: bool = False


@router.get("/status")
def figures_status() -> dict:
    return figures.status()


@router.post("/cache")
async def cache_figures(body: CacheFiguresRequest) -> dict:
    if body.all_installed:
        return await asyncio.to_thread(figures.cache_all_installed)
    if body.title is not None:
        return await asyncio.to_thread(
            figures.cache_for_title,
            body.title,
            section_id=body.section_id,
            part=body.part,
        )
    if body.ids:
        specs = []
        for raw in body.ids:
            fid = (raw or "").strip()
            if not figures.valid_figure_id(fid):
                continue
            if fid.startswith("ecfr-"):
                name = fid[len("ecfr-"):]
                spec = figures.figure_spec(f"/graphics/{name}")
            else:
                spec = figures.figure_spec(f"/graphics/{fid}.gif")
            if spec is not None:
                specs.append(spec)
        return await asyncio.to_thread(figures.cache_specs, specs)
    raise HTTPException(400, "Provide title, ids, or all_installed=true.")


@router.get("/{figure_id}")
def get_figure(figure_id: str, request: Request) -> Response:
    if not figures.valid_figure_id(figure_id):
        raise HTTPException(404, "Figure not found.")
    row = figures.get_figure(figure_id)
    if row is None:
        raise HTTPException(404, "Figure is not cached offline.")
    etag = f'"{row["sha256"]}"'
    headers = {
        "ETag": etag,
        "Cache-Control": "public, max-age=86400",
        "X-Figure-Rotation": str(int(row["rotation"] or 0)),
    }
    inm = request.headers.get("if-none-match", "")
    if inm and (inm.strip() == etag or inm.strip() == f"W/{etag}" or inm.strip() == "*"):
        return Response(status_code=304, headers=headers)
    return Response(content=bytes(row["data"]), media_type=row["content_type"], headers=headers)
