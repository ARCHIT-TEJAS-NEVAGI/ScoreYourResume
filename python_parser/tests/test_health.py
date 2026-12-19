"""Tests for the liveness endpoint and API surface."""

from __future__ import annotations


def test_health_returns_healthy(client) -> None:
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "healthy"}


def test_swagger_and_openapi_available(client) -> None:
    docs = client.get("/docs")
    assert docs.status_code == 200

    schema = client.get("/openapi.json")
    assert schema.status_code == 200
    paths = schema.json()["paths"]
    assert "/health" in paths
    assert "/parse" in paths
