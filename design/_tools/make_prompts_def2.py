# -*- coding: utf-8 -*-
"""W4 迭代：口味报告提示词 v2 —— 强调恰好四张维度卡片，齐全不重复。"""
import io, os

BASE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "prompts")


def rd(name):
    return io.open(os.path.join(BASE, name), encoding="utf-8").read()


def wr(name, text):
    io.open(os.path.join(BASE, name), "w", encoding="utf-8").write(text)


for d in ("D", "E", "F"):
    t = rd(f"{d}-report.txt")
    old = "5）四张等宽"
    new = "5）下方横向排成一行恰好四张等宽卡片——『文风』『结构』『内容』『雷点』各出现一次，不能重复、不能缺少，也不要把两张合并成一张，顶部各有小标题："
    if old in t:
        t = t.replace(old, new)
    t = t.replace("6）底部「原文例句」小标题", "每张卡片的正文只写一到两行、简短清晰，标签不要与正文重叠。\n6）底部「原文例句」小标题")
    wr(f"{d}-report-v2.txt", t)
    print(d, "v2 chars:", len(t))
