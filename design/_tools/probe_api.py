# -*- coding: utf-8 -*-
"""诊断生图接口：只打印状态、模型名、URL 主机等非敏感信息。"""
import json, os, sys, time, urllib.request, urllib.error
from urllib.parse import urlparse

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


env = load_env()
base = env["IMAGE_BASE_URL"].rstrip("/")
key = env["IMAGE_API_KEY"]
print("base host:", urlparse(base).hostname, "base path:", urlparse(base).path)
print("configured model:", env.get("IMAGE_MODEL"))

req = urllib.request.Request(base + "/models", headers={"Authorization": "Bearer " + key})
try:
    with urllib.request.urlopen(req, timeout=40) as r:
        obj = json.loads(r.read().decode("utf-8", "replace"))
    ids = [m.get("id") for m in obj.get("data", [])]
    print("models status ok, count:", len(ids))
    print("models:", ", ".join(str(x) for x in ids[:60]))
except urllib.error.HTTPError as e:
    print("models HTTP", e.code, e.read()[:300])
except Exception as e:
    print("models error:", repr(e))
