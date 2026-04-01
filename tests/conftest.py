"""Pytest conftest that stubs missing third-party packages for CI-lite environments."""

import importlib.util
import sys
import types
from unittest.mock import MagicMock

_MISSING_TOP_LEVEL = [
    "deepagents",
    "langchain",
    "langchain_daytona",
    "langchain_modal",
    "langchain_runloop",
    "daytona",
    "modal",
    "runloop_api_client",
    "exa_py",
    "markdownify",
]

_need_stubs = any(mod not in sys.modules and importlib.util.find_spec(mod) is None for mod in _MISSING_TOP_LEVEL)

if _need_stubs:
    spec = importlib.util.spec_from_file_location(
        "agent.middleware.logging", "agent/middleware/logging.py"
    )
    logging_mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(logging_mod)

    middleware_pkg = types.ModuleType("agent.middleware")
    middleware_pkg.RequestLoggingMiddleware = logging_mod.RequestLoggingMiddleware
    middleware_pkg.__path__ = ["agent/middleware"]
    sys.modules["agent.middleware"] = middleware_pkg
    sys.modules["agent.middleware.logging"] = logging_mod

    for sub in ["check_message_queue", "ensure_no_empty_msg", "open_pr", "tool_error_handler"]:
        sys.modules[f"agent.middleware.{sub}"] = MagicMock()
