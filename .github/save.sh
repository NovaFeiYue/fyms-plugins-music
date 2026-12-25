#!/usr/bin/env bash
# 发布工作流的第二步：核对打好的包，存进仓库的 packages/。
#   bash .github/save.sh <打好的包所在的目录>
# 只准加新的安装包，换 index.json 和图标。以前发布的变了、少了，或混进别的文件，都不存。
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
new="$1"

# 打包以后 main 又有新提交，这次就不发布，由那个提交自己的发布来做。只多了自动提交的安装包不算。
git fetch --quiet origin main
if ! git diff --quiet "$GITHUB_SHA" FETCH_HEAD -- . ':(exclude)packages'; then
  echo "::notice::main 有更新的提交，由下一次发布来做"
  exit 0
fi
git checkout --quiet FETCH_HEAD

die() { echo "::error::$*"; exit 1; }
[[ -f "$new/index.json" ]] || die "没有 index.json"
while IFS= read -r -d '' file; do
  name="${file#"$new"/}"
  [[ -f "$file" && ! -L "$file" && ("$name" == index.json || "$name" =~ ^([a-z0-9][a-z0-9._-]*\.fyp|icons/[a-z0-9][a-z0-9._-]*\.png)$) ]] || die "多出来的文件：$name"
done < <(find "$new" -mindepth 1 ! -path "$new/icons" -print0)
while IFS= read -r icon; do
  [[ -f "$new/$icon" ]] || die "索引里的图标 $icon 没有给"
done < <(sed -n 's/.*"icon": *"\(icons\/[^"]*\)".*/\1/p' "$new/index.json")
for old in packages/*.fyp; do
  [[ ! -f "$old" ]] || cmp -s "$old" "$new/$(basename "$old")" || die "已经发布的 $(basename "$old") 变了或少了"
done

mkdir -p packages
rm -rf packages/icons
cp -r "$new"/. packages/
git add packages
if ! git diff --cached --quiet; then
  git config user.name "github-actions[bot]"
  git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
  git commit --quiet -m "发布新版本"
  git push --quiet origin HEAD:main
fi
echo "ready=true" >> "$GITHUB_OUTPUT"
