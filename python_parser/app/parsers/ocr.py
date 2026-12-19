"""Shared OCR helpers used by the image and PDF parsers.

The OCR engine loads several ONNX models on first use (a few seconds and a few
hundred MB of RAM), so it is created once per process and reused for every
request. The first OCR request pays the load cost; subsequent ones reuse the
singleton.
"""

from __future__ import annotations

import threading

import numpy as np
from PIL import Image, ImageOps

_engine: object | None = None
_engine_lock = threading.Lock()


def _get_engine() -> object:
    """Return the process-wide RapidOCR engine, creating it on first use."""
    global _engine
    if _engine is None:
        with _engine_lock:
            if _engine is None:
                # Imported lazily so the app still boots if OCR deps are absent.
                from rapidocr import RapidOCR

                _engine = RapidOCR()
    return _engine


def ocr_text_from_image(image: Image.Image) -> str:
    """Run OCR on a PIL image and return the recognised text line by line.

    EXIF orientation is applied before OCR so rotated/scanned photos are read
    correctly, and the image is normalized to a 3-channel RGB frame (dropping
    alpha avoids surprises with transparent PNGs).

    Args:
        image: The source image, in any PIL-supported mode.

    Returns:
        str: Recognised text lines joined with ``\\n`` (empty if nothing read).

    Raises:
        Exception: The underlying engine error; callers decide how to surface it.
    """
    oriented = ImageOps.exif_transpose(image)
    frame = np.asarray(oriented.convert("RGB"))
    output = _get_engine()(frame)
    return _text_from_output(output)


def _text_from_output(output: object) -> str:
    """Extract recognized lines from either rapidocr API generation.

    - rapidocr >= 3.x returns a ``RapidOCROutput`` object exposing ``.txts``.
    - rapidocr 2.x returned a ``(result, elapsed)`` tuple where ``result`` is a
      list of ``[box, text, score]`` entries.
    """
    if isinstance(output, tuple):  # legacy 2.x contract
        result = output[0] or []
        return "\n".join(entry[1] for entry in result)

    txts = getattr(output, "txts", None) or ()
    return "\n".join(str(text) for text in txts)
