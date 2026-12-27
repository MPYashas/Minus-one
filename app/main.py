import os
import time
from collections import OrderedDict
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from starlette.responses import JSONResponse

try:
    from dotenv import load_dotenv

    load_dotenv(Path(__file__).resolve().parent.parent / ".env")
except ImportError:
    pass

from app.routers import ai, analysis, dataflow, files, insights, intelligence, navigation, sessions, simplification, upload, workflows
from app.services.repo_loader import MAX_UPLOAD_BYTES, MAX_UPLOAD_MB, cleanup_stale_temp_repos


MULTIPART_OVERHEAD_BYTES = 5 * 1024 * 1024
MAX_REQUEST_BYTES = MAX_UPLOAD_BYTES + MULTIPART_OVERHEAD_BYTES
MAX_REQUEST_MB = MAX_REQUEST_BYTES // (1024 * 1024)
RATE_WINDOW_SECONDS = 60.0


def _positive_int_env(name: str, default: int, *, maximum: int) -> int:
    try:
        value = int(os.getenv(name, str(default)))
    except (TypeError, ValueError):
        return default
    return min(maximum, max(1, value))


MAX_UPLOADS_PER_MINUTE = _positive_int_env(
    "MINUSONE_UPLOADS_PER_MINUTE",
    _positive_int_env("CODEATLAS_UPLOADS_PER_MINUTE", 10, maximum=1000),
    maximum=1000,
)
_request_buckets: OrderedDict[str, tuple[int, float]] = OrderedDict()


class RequestBodyTooLarge(Exception):
    """Raised when an upload exceeds the configured byte limit."""


class RequestBodyLimitMiddleware:
    """Enforce a request-body limit even when Content-Length is absent."""

    def __init__(self, app, max_bytes: int) -> None:
        self.app = app
        self.max_bytes = max_bytes

    async def __call__(self, scope, receive, send) -> None:
        upload_paths = {
            "/api/upload",
            "/api/upload/github",
            "/api/intelligence/upload",
            "/api/intelligence/upload/github",
            "/api/ai/ask",
        }
        if scope["type"] != "http" or scope.get("path") not in upload_paths:
            await self.app(scope, receive, send)
            return

        headers = dict(scope.get("headers", []))
        raw_length = headers.get(b"content-length")
        if raw_length is not None:
            try:
                content_length = int(raw_length)
            except (TypeError, ValueError):
                response = JSONResponse(
                    status_code=400,
                    content={"detail": "Invalid Content-Length header."},
                )
                await response(scope, receive, send)
                return
            if content_length < 0:
                response = JSONResponse(
                    status_code=400,
                    content={"detail": "Invalid Content-Length header."},
                )
                await response(scope, receive, send)
                return
            if content_length > self.max_bytes:
                response = JSONResponse(
                    status_code=413,
                    content={
                        "detail": (
                            f"Request body exceeds the {MAX_REQUEST_MB} MB limit "
                            f"(maximum ZIP upload is {MAX_UPLOAD_MB} MB)."
                        )
                    },
                )
                await response(scope, receive, send)
                return

        received = 0

        async def limited_receive():
            nonlocal received
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > self.max_bytes:
                    raise RequestBodyTooLarge()
            return message

        await self.app(scope, limited_receive, send)


_DEV_ENVS = frozenset({"development", "dev", "local"})


def _docs_enabled() -> bool:
    """Enable interactive API docs only in explicit local/development environments."""
    env = (os.getenv("MINUSONE_ENV") or os.getenv("ENVIRONMENT") or "production").strip().lower()
    if env not in _DEV_ENVS:
        return False
    explicit = os.getenv("MINUSONE_ENABLE_DOCS", "").strip().lower()
    if explicit in {"0", "false", "no", "off"}:
        return False
    return True


def create_app() -> FastAPI:
    try:
        cleanup_stale_temp_repos()
    except Exception:
        pass
    expose_docs = _docs_enabled()
    application = FastAPI(
        title="MinusOne",
        description="Interactive Code Intelligence Platform – repository architecture, dependency, and knowledge graph analyzer",
        docs_url="/docs" if expose_docs else None,
        redoc_url="/redoc" if expose_docs else None,
        openapi_url="/openapi.json" if expose_docs else None,
    )
    application.add_middleware(RequestBodyLimitMiddleware, max_bytes=MAX_REQUEST_BYTES)

    @application.exception_handler(RequestBodyTooLarge)
    async def request_body_too_large(_request: Request, _exc: RequestBodyTooLarge):
        return JSONResponse(
            status_code=413,
            content={
                "detail": (
                    f"Request body exceeds the {MAX_REQUEST_MB} MB limit "
                    f"(maximum ZIP upload is {MAX_UPLOAD_MB} MB)."
                )
            },
        )

    application.add_middleware(
        CORSMiddleware,
        allow_origins=_resolve_cors_origins(),
        allow_origin_regex=_resolve_cors_origin_regex(),
        allow_credentials=False,
        allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
        allow_headers=["Content-Type", "X-MinusOne-Client-Token"],
    )

    @application.middleware("http")
    async def request_guards(request: Request, call_next):
        if (
            (request.url.path.startswith("/api/upload") or request.url.path.startswith("/api/intelligence/upload"))
            and request.method == "POST"
        ):
            client_host = request.client.host if request.client else "unknown"
            now = time.monotonic()
            count, reset = _request_buckets.get(
                client_host, (0, now + RATE_WINDOW_SECONDS)
            )
            if now >= reset:
                count, reset = 0, now + RATE_WINDOW_SECONDS
            count += 1
            _request_buckets.pop(client_host, None)
            _request_buckets[client_host] = (count, reset)
            while len(_request_buckets) > 4096:
                _request_buckets.popitem(last=False)

            if count > MAX_UPLOADS_PER_MINUTE:
                return JSONResponse(
                    status_code=429,
                    content={"detail": "Upload rate limit exceeded. Try again shortly."},
                    headers={"Retry-After": str(max(1, int(reset - now)))},
                )

        return await call_next(request)

    @application.middleware("http")
    async def security_headers(request: Request, call_next):
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        response.headers.setdefault(
            "Permissions-Policy",
            "camera=(), microphone=(), geolocation=()",
        )
        response.headers.setdefault("Cache-Control", "no-store")
        response.headers.setdefault("Cross-Origin-Opener-Policy", "same-origin")
        response.headers.setdefault("Cross-Origin-Resource-Policy", "cross-origin")

        is_dev_docs = expose_docs and request.url.path in {"/docs", "/redoc", "/openapi.json"}
        if not is_dev_docs:
            response.headers.setdefault(
                "Content-Security-Policy",
                "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
            )

        env = (os.getenv("MINUSONE_ENV") or os.getenv("ENVIRONMENT") or "production").strip().lower()
        forwarded_proto = (
            request.headers.get("x-forwarded-proto", "").split(",")[0].strip().lower()
        )
        is_https = request.url.scheme == "https" or forwarded_proto == "https"
        if env not in _DEV_ENVS and is_https:
            response.headers.setdefault(
                "Strict-Transport-Security",
                "max-age=31536000",
            )

        return response

    application.include_router(upload.router, prefix="/api")
    application.include_router(intelligence.router, prefix="/api")
    application.include_router(analysis.router, prefix="/api")
    application.include_router(files.router, prefix="/api")
    application.include_router(ai.router, prefix="/api")
    application.include_router(insights.router, prefix="/api")
    application.include_router(workflows.router, prefix="/api")
    application.include_router(navigation.router, prefix="/api")
    application.include_router(simplification.router, prefix="/api")
    application.include_router(dataflow.router, prefix="/api")
    application.include_router(sessions.router, prefix="/api")

    @application.get("/api/health")
    def health():
        return {"status": "ok"}

    return application


def _resolve_cors_origins() -> list[str]:
    explicit = os.getenv("MINUSONE_CORS_ORIGINS")
    if explicit is None:
        explicit = os.getenv("CODEATLAS_CORS_ORIGINS")
    if explicit is not None:
        return [origin.strip() for origin in explicit.split(",") if origin.strip()]

    env = (os.getenv("MINUSONE_ENV") or os.getenv("ENVIRONMENT") or "production").strip().lower()
    if env in _DEV_ENVS:
        return ["http://localhost:5173", "http://localhost:3000"]
    return []


def _resolve_cors_origin_regex() -> str | None:
    return os.getenv("MINUSONE_CORS_ORIGIN_REGEX", "").strip() or None


allowed_origins = _resolve_cors_origins()
allowed_origin_regex = _resolve_cors_origin_regex()

app = create_app()
