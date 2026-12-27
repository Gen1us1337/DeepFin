# -*- coding: utf-8 -*-
"""把 shell.html + style.css + data.js + app-render.js + app-actions.js 打包成单文件 ui-prototype.html。"""
import io, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
DESIGN = os.path.dirname(os.path.dirname(HERE))


def rd(name):
    return io.open(os.path.join(HERE, name), encoding="utf-8").read()


shell = rd("shell.html")
css = rd("style.css")
js = "\n\n".join([rd("data.js"), rd("app-render.js"), rd("app-actions.js")])

# 先落一个临时 JS 供 node --check 做语法检查
io.open(os.path.join(HERE, "_bundle.check.js"), "w", encoding="utf-8").write(js)

out = shell.replace("/*__CSS__*/", "\x00CSS\x00").replace("/*__JS__*/", "\x00JS\x00")
out = out.replace("\x00CSS\x00", css).replace("\x00JS\x00", js)
target = os.path.join(DESIGN, "ui-prototype.html")
io.open(target, "w", encoding="utf-8", newline="\n").write(out)
print("built:", target)
print("size chars:", len(out), "| css:", len(css), "| js:", len(js))
