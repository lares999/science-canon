"""Read-only adapters that wrap existing graph repos as Tradition Packs (docs/ARCHITECTURE.md §8)."""

from importlib import import_module


def _lazy(name: str):
    return lambda: import_module(f"visvarupa.adapters.{name}")


ADAPTERS = {
    "gitagraph": _lazy("gitagraph"),
    "upasarathi": _lazy("upasarathi"),
    "vedagraph": _lazy("vedagraph"),
    "trikakosh": _lazy("trikakosh"),
}
