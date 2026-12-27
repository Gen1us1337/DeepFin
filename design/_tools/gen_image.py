# -*- coding: utf-8 -*-
"""DeepFin 设计稿生图脚本（仅从 DeepFin/.env.local 读取密钥，绝不打印）。
用法: python gen_image.py --prompt-file p.txt --out out.png [--size 1440x900] [--n 1] [--reference img.png] [--seed 123]
"""
import argparse, base64, io, json, os, sys, time, urllib.request, urllib.error

HERE = os.path.dirname(os.path.abspath(__file__))
ENV_PATH = os.path.normpath(os.path.join(HERE, "..", "..", ".env.local"))


def load_env():
    env = {}
    with open(ENV_PATH, "r", encoding="utf-8-sig") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            env[k.strip()] = v.strip().strip('"').strip("'")
    return env


def post_json(url, payload, api_key, timeout=300, extra_headers=None):
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    headers = {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + api_key,
    }
    if extra_headers:
        headers.update(extra_headers)
    req = urllib.request.Request(url, data=data, method="POST", headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--prompt-file", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--size", default="1440x900")
    ap.add_argument("--n", type=int, default=1)
    ap.add_argument("--seed", type=int, default=None)
    ap.add_argument("--watermark", action="store_true")
    ap.add_argument("--width", type=int, default=0, help="输出 PNG 宽（0=保持接口原尺寸）")
    ap.add_argument("--height", type=int, default=0, help="输出 PNG 高")
    ap.add_argument("--raw-jpeg", default="", help="把接口原始字节另存到此路径（调试用）")
    ap.add_argument("--image", default="", help="参考图路径（图生图/改图，转 data URL 传入）")
    ap.add_argument("--image-field", default="image", help="图生图字段名（默认 image）")
    ap.add_argument("--model", default="", help="覆盖 IMAGE_MODEL（仅用于对比测试）")
    ap.add_argument("--meta-only", action="store_true", help="只打印响应元数据字段，不落盘")
    ap.add_argument("--crop-bottom", type=int, default=0, help="先从接口原图底部裁掉 N 像素（去水印）")
    ap.add_argument("--save-native", default="", help="另存接口原尺寸图（PNG）到此路径")
    args = ap.parse_args()

    env = load_env()
    base = env["IMAGE_BASE_URL"].rstrip("/")
    key = env["IMAGE_API_KEY"]
    model = args.model or env.get("IMAGE_MODEL", "")
    print("using model:", model)
    prompt = open(args.prompt_file, "r", encoding="utf-8").read().strip()

    # 按 .env.local 的 IMAGE_BASE_URL 自动选择参数风格：
    # - SiliconFlow: image_size（Z-Image 系列要求）+ X-Enable-Watermark: 0
    # - 其它 OpenAI 兼容网关: size + response_format + watermark
    from urllib.parse import urlparse
    host = (urlparse(base).hostname or "").lower()
    extra_headers = {}
    if "siliconflow" in host:
        payload = {"model": model, "prompt": prompt, "image_size": args.size}
        extra_headers["X-Enable-Watermark"] = "0"
        print("api style: siliconflow image_size =", args.size)
    else:
        payload = {
            "model": model,
            "prompt": prompt,
            "size": args.size,
            "response_format": "b64_json",
            "watermark": bool(args.watermark),
        }
        print("api style: openai-compatible size =", args.size)
    if args.n and args.n > 1:
        payload["n"] = args.n
    if args.seed is not None:
        payload["seed"] = args.seed
    if args.image:
        from PIL import Image as _I
        with open(args.image, "rb") as f:
            _b = f.read()
        _im = _I.open(io.BytesIO(_b)).convert("RGB")
        _buf = io.BytesIO()
        _im.save(_buf, "PNG")
        payload[args.image_field] = "data:image/png;base64," + base64.b64encode(_buf.getvalue()).decode("ascii")
        print("ref image attached:", args.image, _im.size)

    t0 = time.time()
    status, raw = post_json(base + "/images/generations", payload, key, extra_headers=extra_headers)
    dt = time.time() - t0
    print("HTTP", status, "in %.1fs" % dt, "bytes", len(raw))
    if status != 200:
        try:
            err = json.loads(raw.decode("utf-8", "replace"))
            print("ERROR:", json.dumps(err, ensure_ascii=False)[:1200])
        except Exception:
            print("ERROR(raw):", raw[:800])
        sys.exit(2)
    obj = json.loads(raw.decode("utf-8"))
    # 只打印非敏感元数据（不打印 URL 里的签名参数）
    meta = {k: v for k, v in obj.items() if k not in ("data", "images")}
    print("meta:", json.dumps(meta, ensure_ascii=False)[:500])
    # 兼容 data[].b64_json / url 以及 SiliconFlow 的 images[].url
    items = obj.get("data") or obj.get("images") or []
    for it in items:
        if it.get("url"):
            from urllib.parse import urlparse
            pu = urlparse(it["url"])
            print("image url host:", pu.hostname, "path head:", pu.path[:40])
    if args.meta_only:
        sys.exit(0)
    print("items:", len(items), "keys:", list(items[0].keys()) if items else None)
    if not items:
        print("NO DATA:", json.dumps(obj, ensure_ascii=False)[:800])
        sys.exit(3)
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    base_out, ext = os.path.splitext(args.out)
    for i, it in enumerate(items):
        out = args.out if i == 0 else "%s_v%d%s" % (base_out, i + 1, ext)
        if it.get("b64_json"):
            img = base64.b64decode(it["b64_json"])
        elif it.get("url"):
            req = urllib.request.Request(it["url"], headers={"User-Agent": "Mozilla/5.0"})
            with urllib.request.urlopen(req, timeout=180) as r:
                img = r.read()
        else:
            print("item has no image:", list(it.keys()))
            continue
        # 接口可能返回 JPEG/WebP 字节：统一经 Pillow 落成真实 PNG，并可缩放到目标尺寸
        if args.raw_jpeg:
            raw_path = args.raw_jpeg if i == 0 else "%s_v%d%s" % (os.path.splitext(args.raw_jpeg)[0], i + 1, os.path.splitext(args.raw_jpeg)[1])
            with open(raw_path, "wb") as f:
                f.write(img)
        try:
            from PIL import Image
            im = Image.open(io.BytesIO(img)).convert("RGB")
            print("api image:", im.size)
            w, h = im.size
            if args.crop_bottom and args.crop_bottom < h:
                im = im.crop((0, 0, w, h - args.crop_bottom))
                w, h = im.size
            if args.save_native:
                im.save(args.save_native, "PNG")
                print("native saved:", args.save_native, im.size)
            if args.width and args.height and (w != args.width or h != args.height):
                im = im.resize((args.width, args.height), Image.LANCZOS)
            im.save(out, "PNG", optimize=True)
            print("saved", out, im.size, os.path.getsize(out), "bytes (PNG)")
        except Exception as e:
            raw_out = os.path.splitext(out)[0] + ".raw" + ext
            with open(raw_out, "wb") as f:
                f.write(img)
            print("PIL convert failed (%r); raw saved %s" % (e, raw_out))
    # usage 信息（不含密钥）
    usage = obj.get("usage")
    if usage:
        print("usage:", json.dumps(usage, ensure_ascii=False)[:300])


if __name__ == "__main__":
    main()
