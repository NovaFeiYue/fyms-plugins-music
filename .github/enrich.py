"""给 packages/index.json 补上图标、用途和接替者，都从最新的安装包里取；图标另存到 packages/icons/。

新版的 fyms plugin index 自己会写这些。FYMS_IMAGE 换成带它的镜像以后，这个文件就可以删掉。
"""
import json
import pathlib
import sys
import zipfile

root = pathlib.Path(sys.argv[1])
path = root / "index.json"
index = json.loads(path.read_text(encoding="utf-8"))
kept = set()
for plugin in index["plugins"]:
    version = plugin["versions"][0]["version"]  # 新的在前
    with zipfile.ZipFile(root / f"{plugin['id']}-{version}.fyp") as package:
        manifest = json.loads(package.read("plugin.json"))
        icon = package.read("icon.png") if "icon.png" in package.namelist() else b""
    versions = plugin.pop("versions")
    for name in ("icon", "provides", "replacedBy"):
        plugin.pop(name, None)
    if icon:
        name = f"icons/{plugin['id']}-{version}.png"
        (root / "icons").mkdir(exist_ok=True)
        (root / name).write_bytes(icon)
        kept.add(root / name)
        plugin["icon"] = name
    if manifest["provides"]:
        plugin["provides"] = [item["type"] for item in manifest["provides"]]
    if manifest.get("replacedBy"):
        plugin["replacedBy"] = manifest["replacedBy"]
    plugin["versions"] = versions
for old in (root / "icons").glob("*.png"):
    if old not in kept:
        old.unlink()
path.write_text(json.dumps(index, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
print(f"索引里有 {len(index['plugins'])} 个插件，{len(kept)} 个有图标")
