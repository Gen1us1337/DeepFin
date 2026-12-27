# -*- coding: utf-8 -*-
"""W4 联系表：D/E/F 三个新方向全部候选（含 3 张报告 v2 迭代）。"""
import os
from PIL import Image, ImageDraw, ImageFont

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CAND = os.path.join(BASE, "_tools", "candidates")
FONT_B = r"C:\Windows\Fonts\msyhbd.ttc"
FONT_R = r"C:\Windows\Fonts\msyh.ttc"

F_TITLE = ImageFont.truetype(FONT_B, 32)
F_SUB = ImageFont.truetype(FONT_R, 17)
F_LABEL = ImageFont.truetype(FONT_B, 17)
F_ISSUE = ImageFont.truetype(FONT_R, 14.5)

BG = (244, 244, 242)
CARD = (255, 255, 255)
INK = (24, 24, 26)
MUTED = (100, 102, 108)
ACCENT = (232, 80, 45)
LINE = (229, 228, 224)
CELL_W, IMG_W, IMG_H = 480, 452, 254
GAP, MARGIN, HEADER, COLS = 18, 30, 104, 3


def wrap(draw, text, font, width):
    lines, cur = [], ""
    for ch in text:
        if ch == "\n":
            lines.append(cur); cur = ""; continue
        if draw.textlength(cur + ch, font=font) > width and cur:
            lines.append(cur); cur = ch
        else:
            cur += ch
    if cur:
        lines.append(cur)
    return lines


entries = [
    ("D_desk_s601.png", "★ D_desk_s601｜留白纸感·创作台【交付】",
     "暖白三面板 + 朱红点缀，最完整；错字：导航「参考作品」、缺第一卷/第一章、右栏缺「世界观」、多出重复周叙白；按钮「多版本」变灰圆"),
    ("D_report_s602.png", "★ D_report_s602｜留白纸感·口味报告【交付】",
     "暖白 + 朱红报告页；问题：侧栏选中书与主书不一致、四卡缺「内容」并重复「雷点」、正文多字错位；版式气质成立"),
    ("D_report_v2_s702.png", "D_report_v2_s702｜口味报告·补卡迭代",
     "四张卡齐全但「雷点」重复缺「结构」，右上「补充说明」成段错字，整体偏白；未选用"),
    ("E_desk_s603.png", "★ E_desk_s603｜清透冷白·创作台【交付】",
     "冷白应用窗体 + 青蓝点缀，清透现代；问题：左栏选中「我的口味」、右栏三人重复周叙白、标签页「人物色裸」、按钮「多问本」"),
    ("E_report_s604.png", "★ E_report_s604｜清透冷白·口味报告【交付】",
     "最干净的现代报告页；问题：维度卡只有 3 张（缺「文风」）、书单缺《南方有雪》、个别标签字错"),
    ("E_report_v2_s703.png", "E_report_v2_s703｜口味报告·补卡迭代",
     "仍是 3 张卡（缺文风），底部「原文例句」只剩标题、未画出引文卡；未选用"),
    ("F_desk_s605.png", "★ F_desk_s605｜现代深色·创作台【交付】",
     "深炭黑 + 亮绿点缀，暗色气质最佳；问题：导航 2×2、章节「一章 渡口」、开关行重复「创作节奏」、右栏重复周叙白"),
    ("F_report_s606.png", "★ F_report_s606｜现代深色·口味报告【交付】",
     "炭黑 + 青柠绿报告页，整体平衡；问题：维度卡 3 张（缺「文风」）、首卡标签串行、个别错字"),
    ("F_report_v2_s704.png", "F_report_v2_s704｜口味报告·补卡迭代",
     "出现 5 张卡（「原文例句」被画成卡片、「雷点」重复）、书单重复；未选用"),
]

rows = (len(entries) + COLS - 1) // COLS
cell_h = 12 + IMG_H + 10 + 24 + 2 * 21 + 10
W = MARGIN * 2 + COLS * CELL_W + (COLS - 1) * GAP
H = HEADER + rows * cell_h + (rows - 1) * GAP + MARGIN
sheet = Image.new("RGB", (W, H), BG)
d = ImageDraw.Draw(sheet)
d.text((MARGIN, 22), "候选图总览 4 / 4｜W4 新三方向：D 留白纸感 / E 清透冷白 / F 现代深色", font=F_TITLE, fill=INK)
d.text((MARGIN, 66), "SiliconFlow · Z-Image-Turbo · image_size 1600x900 → 1600×900 PNG · X-Enable-Watermark: 0；★ 为交付稿，其余为保留候选。",
       font=F_SUB, fill=MUTED)

for i, (fname, label, issue) in enumerate(entries):
    r, c = divmod(i, COLS)
    x = MARGIN + c * (CELL_W + GAP)
    y = HEADER + r * (cell_h + GAP)
    d.rounded_rectangle([x, y, x + CELL_W, y + cell_h], radius=14, fill=CARD, outline=LINE, width=1)
    im = Image.open(os.path.join(CAND, fname)).convert("RGB")
    im.thumbnail((IMG_W, IMG_H), Image.LANCZOS)
    sheet.paste(im, (x + 14 + (IMG_W - im.width) // 2, y + 12 + (IMG_H - im.height) // 2))
    d.rectangle([x + 14, y + 12, x + 14 + IMG_W, y + 12 + IMG_H], outline=(236, 235, 232), width=1)
    is_final = label.startswith("★")
    d.text((x + 16, y + 12 + IMG_H + 10), label, font=F_LABEL, fill=ACCENT if is_final else INK)
    lines = wrap(d, issue, F_ISSUE, CELL_W - 32)
    for k, ln in enumerate(lines[:2]):
        if k == 1 and len(lines) > 2:
            ln = ln[:-1] + "…"
        d.text((x + 16, y + 12 + IMG_H + 10 + 27 + k * 21), ln, font=F_ISSUE, fill=MUTED)

out = os.path.join(BASE, "候选图总览-4-DEF新三方向.png")
sheet.save(out, "PNG", optimize=True)
print("saved", out, sheet.size)
