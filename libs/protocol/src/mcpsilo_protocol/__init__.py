"""Contracts shared by the mcpsilo parts."""

from mcpsilo_protocol.executor import (
    EXECUTE_PATH,
    EXECUTOR_PORT,
    EXECUTOR_TOKEN_VARIABLE,
    CommandRequest,
    CommandResult,
)
from mcpsilo_protocol.registry import REGISTRY_FILE, Registry, RegistryProject

__all__ = [
    "EXECUTE_PATH",
    "EXECUTOR_PORT",
    "EXECUTOR_TOKEN_VARIABLE",
    "REGISTRY_FILE",
    "CommandRequest",
    "CommandResult",
    "Registry",
    "RegistryProject",
]
