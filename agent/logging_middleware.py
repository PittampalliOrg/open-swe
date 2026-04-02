"""HTTP request logging middleware for the FastAPI webapp."""

import logging
import time

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request

logger = logging.getLogger(__name__)


class LoggingMiddleware(BaseHTTPMiddleware):
    """Log method, path, status code, and duration for every HTTP request."""

    async def dispatch(self, request: Request, call_next):
        start = time.perf_counter()
        response = await call_next(request)
        duration_ms = (time.perf_counter() - start) * 1000

        client_host = request.client.host if request.client else "unknown"
        method = request.method
        path = request.url.path
        status_code = response.status_code

        msg = '"%s %s" %s %s %.2fms', method, path, status_code, client_host, duration_ms
        if status_code >= 400:
            logger.warning(*msg)
        else:
            logger.info(*msg)

        return response
