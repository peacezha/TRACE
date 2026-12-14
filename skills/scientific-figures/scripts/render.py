"""Reproduce the bundled plates in a new, self-contained directory."""
from __future__ import annotations

import argparse
import shutil
import subprocess
import sys
from pathlib import Path


SCRIPTS = Path(__file__).resolve().parent
EXAMPLES = SCRIPTS / "examples"
V4 = EXAMPLES / "v4"
PLATES = {
    "quant": ("F1", 6),
    "microscopy": ("F2", 5),
    "tissue": ("F3", 2),
    "dense": ("F4", 16),
}


def render(which: str, output: Path) -> None:
    if output.exists() and (not output.is_dir() or any(output.iterdir())):
        raise SystemExit(f"Choose a new or empty output directory: {output}")

    names = list(PLATES) if which == "all" else [which]
    folders = ["code", "data", "figures", "layers", "lab-notebook"]
    for folder in folders:
        (output / folder).mkdir(parents=True, exist_ok=True)

    code = [SCRIPTS / "studio.py", *(V4 / f"{name}.py" for name in names)]
    data = []
    if {"quant", "dense"}.intersection(names):
        code.append(V4 / "observations.py")
        data.append(EXAMPLES / "pairs.csv")
    if "tissue" in names:
        code.append(SCRIPTS / "vectorart.py")
    if "microscopy" in names:
        data.extend(V4 / f for f in ["ihc.png", "source.txt", "LICENSE.txt"])

    for source in code:
        shutil.copyfile(source, output / "code" / source.name)
    for source in data:
        shutil.copyfile(source, output / "data" / source.name)

    for name in names:
        prefix, count = PLATES[name]
        print(f"Rendering {prefix} ({name})", flush=True)
        subprocess.run(
            [sys.executable, "-B", str(output / "code" / f"{name}.py")],
            cwd=output,
            check=True,
        )
        for suffix in ["svg", "pdf", "png"]:
            files = sorted((output / "figures").glob(f"{prefix}*.{suffix}"))
            if len(files) != count + 1 or not all(f.stat().st_size for f in files):
                raise RuntimeError(f"Incomplete {suffix} output for {prefix}")
    print(f"Saved to {output / 'figures'}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("plate", choices=["all", *PLATES], nargs="?", default="all")
    parser.add_argument("--out", type=Path, default=Path("build"))
    args = parser.parse_args()
    render(args.plate, args.out.resolve())


if __name__ == "__main__":
    main()
