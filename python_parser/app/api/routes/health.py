"""Liveness probe."""

from __future__ import annotations

from fastapi import APIRouter

from app.schemas.responses import HealthResponse

router = APIRouter(tags=["health"])


@router.get(
    "/health",
    response_model=HealthResponse,
    summary="Liveness probe",
    description="Returns a static payload used by Render and load balancers.",
    response_description="Service is up",
)
async def health() -> HealthResponse:
    """Return ``{"status": "healthy"}``."""
    return HealthResponse(status="healthy")
