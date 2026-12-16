#!/usr/bin/env python3
"""Build small WOFF2 subsets of LXGW WenKai from the full TTF releases.

Usage: python3 tools/fonts/build-subset.py <regular.ttf> <bold.ttf> [output_dir]
Collects every character used in src/ and dist/ so the static site never needs
more than one regular and one bold font file.
"""
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
EXTRA = "，。、；：？！“”‘’（）【】《》〈〉「」『』…—·～￥←→↑↓↗✓×÷±≤≥°•　0123456789"


def collect_chars() -> str:
    chars = set(chr(i) for i in range(0x20, 0x7f))
    chars.update(EXTRA)
    for base in (ROOT / "src", ROOT / "dist"):
        if not base.exists():
            continue
        for path in base.rglob("*"):
            if not path.is_file() or path.suffix.lower() not in {".astro", ".md", ".ts", ".html", ".json", ".xml", ".css"}:
                continue
            if path.suffix.lower() == ".css" and base.name == "src":
                continue
            try:
                text = path.read_text(encoding="utf-8")
            except Exception:
                continue
            chars.update(ch for ch in text if ord(ch) > 0x20)
    return "".join(sorted(chars))


def main():
    if len(sys.argv) < 3:
        raise SystemExit(__doc__)
    regular, bold = sys.argv[1], sys.argv[2]
    out_dir = pathlib.Path(sys.argv[3]) if len(sys.argv) > 3 else ROOT / "src" / "assets" / "fonts"
    out_dir.mkdir(parents=True, exist_ok=True)
    chars = collect_chars()
    text_file = out_dir / ".subset-chars.txt"
    text_file.write_text(chars, encoding="utf-8")
    print(f"chars: {len(chars)}")
    pairs = [
        (regular, out_dir / "lxgw-wenkai-regular-subset.woff2"),
        (bold, out_dir / "lxgw-wenkai-bold-subset.woff2"),
    ]
    for src, dst in pairs:
        cmd = [
            sys.executable, "-m", "fontTools.subset", src,
            f"--text-file={text_file}",
            f"--output-file={dst}",
            "--flavor=woff2",
            "--layout-features=kern,liga,vert,vrt2,locl",
            "--no-hinting",
            "--name-IDs=1,2,4,6",
            "--drop-tables+=DSIG",
        ]
        subprocess.run(cmd, check=True)
        print(f"{dst.name}: {dst.stat().st_size} bytes")
    text_file.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
