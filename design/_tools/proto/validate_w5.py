# -*- coding: utf-8 -*-
import io, os, re
from PIL import Image

b = r"E:\idea project\dsh\DeepFin\design"
html = os.path.join(b, "ui-prototype.html")
s = io.open(html, encoding="utf-8").read()
print("HTML bytes:", os.path.getsize(html), "chars:", len(s))
print("external script:", len(re.findall(r"<script[^>]+src=", s)), "| link tags:", len(re.findall(r"<link\b", s)), "| @import:", s.count("@import"), "| css url(http):", len(re.findall(r"url\(\s*['\"]?https?://", s)))
print("has <svg sprite>:", '<symbol id="i-fish"' in s, "| hash routes in JS:", all(x in s for x in ["'/library'", "'/taste'", "'/works'", "'/settings'", "'/book/'", "'/work/'"]))
shots = ["light-library", "dark-library", "light-report", "dark-report", "light-desk", "dark-desk", "light-settings", "dark-settings", "narrow-1100-desk", "narrow-1100-settings"]
for n in shots:
    p = os.path.join(b, "mockup-shots", n + ".png")
    im = Image.open(p)
    print(n, im.format, im.size, os.path.getsize(p), "OK" if os.path.exists(p) else "MISSING")
readme = io.open(os.path.join(b, "README.md"), encoding="utf-8").read()
links = re.findall(r"\]\(([^)]+)\)", readme)
bad = [l for l in links if not l.startswith("http") and not os.path.exists(os.path.join(b, l.replace("/", os.sep)))]
print("README links:", len(links), "missing:", bad)
print("README mentions W5:", "W5 全可交互 HTML 原型" in readme, "| prompt mentions screenshots:", "mockup-shots" in readme)
