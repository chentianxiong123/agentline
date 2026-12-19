"""媒体层:data: 图片落盘换路径标记。压缩后 image_url 无 type,只认前缀。"""
import base64, hashlib, re
from config import IMGDIR
from log import log
def extract_images(req):
    for m in req.get("messages", []):
        c = m.get("content")
        if not isinstance(c, list): continue
        for part in c:
            if not isinstance(part, dict): continue
            url = str((part.get("image_url") or {}).get("url", "") or part.get("url", ""))
            if not url.startswith("data:image/"): continue
            mm = re.match(r"data:image/(\w+);base64,(.*)", url, re.S)
            if not mm: continue
            try: data = base64.b64decode(mm.group(2))
            except Exception: continue
            IMGDIR.mkdir(parents=True, exist_ok=True)
            ext = "jpg" if mm.group(1) in ("jpeg", "jpg") else mm.group(1)
            f = IMGDIR / (hashlib.md5(data).hexdigest()[:16] + "." + ext)
            if not f.exists():
                f.write_bytes(data); log("image", file=str(f), bytes=len(data))
            part.clear(); part.update(type="text", text=f"[图片文件:{f} 用read工具看这张图]")
