"""Domain exceptions that map one-to-one onto HTTP responses.

Every error that leaves the service layer is a subclass of
:class:`ParseAPIError`, so a single exception handler can translate the whole
family. No exception details ever leak internal state to the client — only the
human-readable :attr:`ParseAPIError.detail` message is returned.
"""

from __future__ import annotations


class ParseAPIError(Exception):
    """Base class for all API-level errors raised by this service."""

    status_code: int = 500
    detail: str = "Internal server error"

    def __init__(self, detail: str | None = None) -> None:
        self.detail = detail or self.detail
        super().__init__(self.detail)


class UnsupportedFileError(ParseAPIError):
    """The upload's file extension is not in the allowed set (415)."""

    status_code = 415
    detail = "Unsupported file type. Allowed: pdf, docx, doc, txt, png, jpg, jpeg, jfif"


class FileTooLargeError(ParseAPIError):
    """The upload exceeds the configured size limit (413)."""

    status_code = 413
    detail = "File exceeds the maximum allowed size of 10 MB"


class EmptyFileError(ParseAPIError):
    """The upload contains zero bytes (400)."""

    status_code = 400
    detail = "The uploaded file is empty"


class InvalidFileContentError(ParseAPIError):
    """The file's content does not match its declared type (400)."""

    status_code = 400
    detail = "The uploaded file does not match its declared file type"


class UnauthorizedError(ParseAPIError):
    """Missing or invalid API key (401)."""

    status_code = 401
    detail = "Invalid or missing API key"


class RateLimitExceededError(ParseAPIError):
    """Too many requests from one client (429)."""

    status_code = 429
    detail = "Too many requests. Please retry later."


class PasswordProtectedError(ParseAPIError):
    """The PDF is encrypted and cannot be read without a password (422)."""

    status_code = 422
    detail = "The PDF is password-protected and cannot be read"


class ParseFailedError(ParseAPIError):
    """The file is valid but its text could not be extracted (422)."""

    status_code = 422
    detail = "Failed to extract text from the file"
