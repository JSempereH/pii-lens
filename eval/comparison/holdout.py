"""Generates a fresh synthetic split (seed 303) after the recasing/context/French changes.

The test split (seed 202) was used to spot the French gap, so it is no longer a pure holdout
for that change. This split was generated only after the changes were made.

    python comparison/holdout.py data/holdout.jsonl
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from pii_eval.dataset import generate, write_jsonl  # noqa: E402

HOLDOUT_SEED = 303

if __name__ == "__main__":
    write_jsonl(generate(HOLDOUT_SEED, 1500, "h"), sys.argv[1])
