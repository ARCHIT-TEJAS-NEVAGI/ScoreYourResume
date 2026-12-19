"""Aggregate routers for the API."""

from __future__ import annotations

from fastapi import APIRouter

from app.api.routes.health import router as health_router
from app.api.routes.job_description import router as job_description_router
from app.api.routes.parse import router as parse_router

api_router = APIRouter()
api_router.include_router(health_router)
api_router.include_router(parse_router)
api_router.include_router(job_description_router)

__all__ = ["api_router"]
