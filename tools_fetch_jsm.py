#!/usr/bin/env python3
"""Descarga recursivamente los addons de three.js (examples/jsm) y sus dependencias."""
import re
import sys
import urllib.request
from pathlib import Path

BASE = "https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/"
OUT = Path(__file__).parent / "vendor" / "jsm"

seeds = [
    "postprocessing/EffectComposer.js",
    "postprocessing/UnrealBloomPass.js",
    "postprocessing/OutputPass.js",
    "postprocessing/ShaderPass.js",
    "postprocessing/RenderPass.js",
    "loaders/GLTFLoader.js",
    "postprocessing/SMAAPass.js",
    "postprocessing/GTAOPass.js",
    "shaders/FXAAShader.js",
    "utils/BufferGeometryUtils.js",
    "utils/SkeletonUtils.js",
]

imp_re = re.compile(r"from\s+['\"](\.{1,2}/[^'\"]+)['\"]")
seen = set()


def fetch(rel: str):
    rel = rel.replace("\\", "/").lstrip("./")
    if rel in seen:
        return
    seen.add(rel)
    url = BASE + rel
    dest = OUT / rel
    dest.parent.mkdir(parents=True, exist_ok=True)
    with urllib.request.urlopen(url, timeout=30) as r:
        data = r.read().decode("utf-8")
    dest.write_text(data, encoding="utf-8")
    print("ok", rel)
    for m in imp_re.findall(data):
        child = (dest.parent / m).resolve().relative_to(OUT.resolve()).as_posix()
        fetch(child)


for s in seeds:
    fetch(s)
print("total", len(seen))