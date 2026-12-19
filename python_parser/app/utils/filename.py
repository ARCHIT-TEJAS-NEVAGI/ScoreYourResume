"""Filename sanitization.

The upload's original name is used only for display (the ``fileName`` field)
and extension detection — the bytes themselves are always written to a
server-generated unique name in a controlled directory, so no user input ever
becomes a filesystem path. Sanitization is defense-in-depth on top of that.
"""

from __future__ import annotations


def sanitize_filename(name: str) -> str:
    """Return a safe basename derived from a client-supplied filename.

    - Drops any path components (``../x.pdf``, ``C:\\x.pdf``, ``a/b.pdf``).
    - Removes control characters and leading/trailing dots and whitespace.
    - Caps the length to keep logs and responses tidy.

    Returns ``"upload"`` when nothing usable remains.
    """
    # Normalize both separators and keep only the final component.
    basename = name.replace("\\", "/").rsplit("/", 1)[-1]
    # Strip control chars and non-printable bytes.
    cleaned = "".join(char for char in basename if char.isprintable() and ord(char) >= 32)
    cleaned = cleaned.strip().strip(".")
    return (cleaned[:255] or "upload").strip()
