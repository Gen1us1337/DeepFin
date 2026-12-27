# -*- coding: utf-8 -*-
"""生成 design/prompts.md：记录 W4（D/E/F）新提示词全文。"""
import io, os

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
P = os.path.join(BASE, "_tools", "prompts")


def rd(name):
    return io.open(os.path.join(P, name), encoding="utf-8").read().strip()


items = [
    ("D-desk.txt", "D 留白纸感 · 创作台", 601, "D_desk_s601.png", "交付：D-留白纸感-创作台.png"),
    ("D-report.txt", "D 留白纸感 · 口味报告（首版，交付）", 602, "D_report_s602.png", "交付：D-留白纸感-口味报告.png"),
    ("D-report-v2.txt", "D 留白纸感 · 口味报告 v2（补卡迭代，未选用）", 702, "D_report_v2_s702.png", "保留候选"),
    ("E-desk.txt", "E 清透冷白 · 创作台", 603, "E_desk_s603.png", "交付：E-清透冷白-创作台.png"),
    ("E-report.txt", "E 清透冷白 · 口味报告（首版，交付）", 604, "E_report_s604.png", "交付：E-清透冷白-口味报告.png"),
    ("E-report-v2.txt", "E 清透冷白 · 口味报告 v2（补卡迭代，未选用）", 703, "E_report_v2_s703.png", "保留候选"),
    ("F-desk.txt", "F 现代深色 · 创作台", 605, "F_desk_s605.png", "交付：F-现代深色-创作台.png"),
    ("F-report.txt", "F 现代深色 · 口味报告（首版，交付）", 606, "F_report_s606.png", "交付：F-现代深色-口味报告.png"),
    ("F-report-v2.txt", "F 现代深色 · 口味报告 v2（补卡迭代，未选用）", 704, "F_report_v2_s704.png", "保留候选"),
]

out = []
out.append("# DeepFin · W4 新三方向提示词记录\n")
out.append("> 模型：`.env.local` 当前 `IMAGE_MODEL=Tongyi-MAI/Z-Image-Turbo`（硅基流动 `https://api.siliconflow.cn/v1`，OpenAI 兼容 `/images/generations`）。\n"
           "> 参数：`image_size=1600x900`（接口实际返回 1600×896，脚本用 Pillow LANCZOS 落到 1600×900），请求头 `X-Enable-Watermark: 0` 去平台水印。\n"
           "> 预算：本轮共 9 张付费图（6 张首版 + 3 张口味报告 v2 迭代），未超过 12 张上限；未调用雨云。\n"
           "> 说明：提示词中刻意不写 HEX 色号与尺寸像素，避免 Z-Image 把色号画进图里；以「暖白 / 近黑 / 朱红 / 青蓝 / 深炭黑 / 青柠绿」等色名控制氛围。\n"
           "> 原始提示词文件位于 `_tools/prompts/`，可用 `_tools/gen_image.py --prompt-file ... --size 1600x900 --width 1600 --height 900 --seed ...` 复现。\n")
out.append("\n## 提示词清单\n")
out.append("| # | 提示词文件 | 说明 | seed | 候选输出（`_tools/candidates/`） | 去向 |\n|---|---|---|---|---|---|\n")
for i, (fn, title, seed, outname, dest) in enumerate(items, 1):
    out.append(f"| {i} | `{fn}` | {title} | {seed} | `{outname}` | {dest} |\n")

out.append("\n---\n")
for i, (fn, title, seed, outname, dest) in enumerate(items, 1):
    out.append(f"\n## {i}. {title}\n\n- 提示词文件：`_tools/prompts/{fn}`\n- seed：`{seed}` ｜ 输出：`_tools/candidates/{outname}` ｜ {dest}\n\n```text\n{rd(fn)}\n```\n")

io.open(os.path.join(BASE, "prompts.md"), "w", encoding="utf-8").write("".join(out))
print("prompts.md written, chars:", sum(len(x) for x in out))
