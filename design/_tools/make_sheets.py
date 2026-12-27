# -*- coding: utf-8 -*-
"""生成候选图总览（联系表）：每张候选配文件名、一句话说明与已知问题。"""
import os
from PIL import Image, ImageDraw, ImageFont

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CAND = os.path.join(BASE, "_tools", "candidates")
TOOLS = os.path.join(BASE, "_tools")
FONT_B = r"C:\Windows\Fonts\msyhbd.ttc"
FONT_R = r"C:\Windows\Fonts\msyh.ttc"

F_TITLE = ImageFont.truetype(FONT_B, 34)
F_SUB = ImageFont.truetype(FONT_R, 18)
F_LABEL = ImageFont.truetype(FONT_B, 18)
F_ISSUE = ImageFont.truetype(FONT_R, 15)
F_BADGE = ImageFont.truetype(FONT_B, 15)

BG = (244, 244, 242)
CARD = (255, 255, 255)
INK = (24, 24, 26)
MUTED = (100, 102, 108)
ACCENT = (255, 90, 31)
LINE = (229, 228, 224)

CELL_W, IMG_W, IMG_H = 476, 448, 280
GAP, MARGIN, HEADER = 18, 30, 104
COLS = 3


def wrap(draw, text, font, width):
    lines, cur = [], ""
    for ch in text:
        if ch == "\n":
            lines.append(cur)
            cur = ""
            continue
        if draw.textlength(cur + ch, font=font) > width and cur:
            lines.append(cur)
            cur = ch
        else:
            cur += ch
    if cur:
        lines.append(cur)
    return lines


def build(entries, out_path, title, subtitle):
    rows = (len(entries) + COLS - 1) // COLS
    issue_lines = 2
    cell_h = 12 + IMG_H + 10 + 26 + issue_lines * 22 + 10
    W = MARGIN * 2 + COLS * CELL_W + (COLS - 1) * GAP
    H = HEADER + rows * cell_h + (rows - 1) * GAP + MARGIN
    sheet = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(sheet)
    d.text((MARGIN, 24), title, font=F_TITLE, fill=INK)
    d.text((MARGIN, 68), subtitle, font=F_SUB, fill=MUTED)

    for i, (fname, label, issue) in enumerate(entries):
        r, c = divmod(i, COLS)
        x = MARGIN + c * (CELL_W + GAP)
        y = HEADER + r * (cell_h + GAP)
        path = os.path.join(CAND, fname)
        if not os.path.exists(path):
            path = os.path.join(TOOLS, fname)
        d.rounded_rectangle([x, y, x + CELL_W, y + cell_h], radius=14, fill=CARD, outline=LINE, width=1)
        # image
        try:
            im = Image.open(path).convert("RGB")
            im.thumbnail((IMG_W, IMG_H), Image.LANCZOS)
            ox = x + 14 + (IMG_W - im.width) // 2
            oy = y + 12 + (IMG_H - im.height) // 2
            sheet.paste(im, (ox, oy))
            # subtle frame
            d.rectangle([x + 14, y + 12, x + 14 + IMG_W, y + 12 + IMG_H], outline=(236, 235, 232), width=1)
        except Exception as e:
            d.text((x + 24, y + 24), "load fail: %r" % (e,), font=F_ISSUE, fill=(180, 40, 40))
        # label
        is_final = label.startswith("★")
        d.text((x + 16, y + 12 + IMG_H + 10), label, font=F_LABEL, fill=ACCENT if is_final else INK)
        lines = wrap(d, issue, F_ISSUE, CELL_W - 32)
        for k, ln in enumerate(lines[:issue_lines]):
            if k == issue_lines - 1 and len(lines) > issue_lines:
                ln = ln[:-1] + "…"
            d.text((x + 16, y + 12 + IMG_H + 10 + 28 + k * 22), ln, font=F_ISSUE, fill=MUTED)
    sheet.save(out_path, "PNG", optimize=True)
    print("saved", out_path, sheet.size)


sheet1 = [
    ("test_A_view.png", "test_A（读图转存）｜A 墨韵书斋·首测", "文字基本正确；用户气泡后有多余底色块；1440×900，首测低清"),
    ("test_A_hires.png", "test_A_hires｜A 墨韵书斋·高清", "文字干净；缺「写作模式/创作节奏」小标题，右栏为简版清单"),
    ("A_s2026.png", "A_s2026｜A 墨韵书斋·完整版", "有分段小标题；错字：「设置」写错、用户气泡「周叙白」→「周绪白」"),
    ("A_s3031.png", "A_s3031｜A 墨韵书斋·第三版", "正文/导航/气泡文字全对；右上角多出重复红色「故事圣经」角标"),
    ("A_edit1.png", "A_edit1｜A 改字尝试（seedream 图生图）", "改字未生效，两处错字仍在，基本同 A_s2026"),
    ("B_s2026.png", "B_s2026｜B 深夜书房·初版", "暗色暖金气质佳；林晚头像画成男性，「念旧」字错；「交出信」→「交给他」"),
    ("B_s3031.png", "B_s3031｜B 深夜书房·第二版", "林晚女性、标签正确；错字：导航多「书」，「全自动连写」→「全自动改写」"),
    ("C_s2026.png", "C_s2026｜C 清溪游鱼·初版", "明亮清爽、头像准确；AI 气泡「交出信」→「交已信」"),
    ("C_s3031.png", "C_s3031｜C 清溪游鱼·第二版", "最完整；草稿正文「洗成」→「渡成」，章节折叠小图标略怪"),
]
sheet2 = [
    ("A_r5001.png", "A_r5001｜口味报告·A", "通道刚切硅基流动：大面积伪汉字、版式错乱、有「AI生成」水印，不可用"),
    ("B_r5001.png", "B_r5001｜口味报告·B", "同上：文字乱码、版式崩坏、带「AI生成」水印，不可用"),
    ("C_r5001.png", "C_r5001｜口味报告·C", "同上：文字乱码、色块错乱、带水印，不可用"),
    ("A_v3_s4055.png", "A_v3_s4055｜A 加固提示词版", "Z-Image-Turbo 2048×1280：外框化、文字伪汉字、出现「EFESD」、水印"),
    ("B_v3_s4055.png", "B_v3_s4055｜B 加固提示词版", "文字乱码、局部高光溢出、结构缺漏、带水印"),
    ("C_v3_s4055.png", "C_v3_s4055｜C 加固提示词版", "文字乱码、色块错乱、带水印"),
    ("A_qwen_1664.png", "A_qwen_1664｜Qwen-Image 对比", "把提示词画成色卡/海报：色号入画、插画书页，不是可用 UI；带水印"),
    ("A_zimage_2048.png", "A_zimage_2048｜Z-Image（非 Turbo）对比", "版式破碎、文字大部乱码、提示词括号漏入、带水印"),
    ("A_edit_qwen.png", "A_edit_qwen｜Qwen-Image-Edit 改字尝试", "重绘后文字大面积错乱、1288×808、带「AI生成」水印，不可用"),
    ("probe_zimage_turbo.png", "probe_zimage_turbo｜单卡片探测", "配置的 Z-Image-Turbo 简洁 UI 表现好，文字准确；仅带平台水印（后已用请求头关闭）"),
    ("probe_qwen_image.png", "probe_qwen_image｜单卡片探测", "文字准确、风格朴素；仅带平台水印"),
    ("probe_zimage.png", "probe_zimage｜单卡片探测", "文字准确、偏暗调颗粒感；仅带平台水印"),
]
sheet3 = [
    ("N1_s101.png", "N1_s101｜留白·首版（旧提示词）", "极简气质成立；漏四个主导航、出现色号文字「#F1F0C」「290PM」、右栏三人"),
    ("N1_v2_s201.png", "★ N1_v2_s201｜留白·三栏版【交付 N1】", "「写作模式」→「原作模式」；「人物图鉴」→「伏笔」；右栏多出第三位周叙白；部分标签字错"),
    ("N1b_s305.png", "N1b_s305｜留白·加固提示词", "缺「创作节奏/人机协作」组与两个按钮；选中点落在「参考书库」；右栏标题「人物世界」"),
    ("N2_v2_s201.png", "★ N2_v2_s201｜石墨·三栏暗色版【交付 N2】", "右栏标签「世观/多间线」错字+多余标签行；多出一个重复胶囊；缺三个顶部按钮；章节/伏笔错字"),
    ("N2b_s305.png", "N2b_s305｜石墨·加固提示词", "主区被画成白色、与暗色割裂；左栏缺「设置」；右栏按钮/标签乱字"),
    ("N3_v2_s201.png", "N3_v2_s201｜雾蓝·三栏版", "选中项错为「我的口味」、缺「设置」、缺顶部三个按钮；右栏标签有错字"),
    ("N3b_s305.png", "★ N3b_s305｜雾蓝·加固提示词【交付 N3】", "左侧多出重复「参考书品」、「设置」缺失；右栏多出第三位周叙白；「多版本」→「多问本」"),
]

build(sheet1, os.path.join(BASE, "候选图总览-1-雨云旧三方向.png"),
      "候选图总览 1 / 3｜雨云 · 豆包 Seedream 旧三方向探索（非简约旧方案）",
      "旧方向：A 墨韵书斋 / B 深夜书房 / C 清溪游鱼。全部保留作对照，最终交付以「简约现代」新方向为准。")
build(sheet2, os.path.join(BASE, "候选图总览-2-口味报告与硅基流动尝试.png"),
      "候选图总览 2 / 3｜口味报告页尝试 + 硅基流动各模型测试",
      "通道切换后（Z-Image-Turbo / Z-Image / Qwen-Image / Qwen-Image-Edit）的真实样例，全部保留。")
build(sheet3, os.path.join(BASE, "候选图总览-3-简约现代新方向.png"),
      "候选图总览 3 / 3｜简约 · 现代新方向（Z-Image-Turbo，1600×1000 → 1440×900）",
      "N1 留白（暖白橙）/ N2 石墨（暗色青柠）/ N3 雾蓝（冷色钴蓝）；★ 为本次交付稿。按用户要求，错字不否决，仅记录。")
