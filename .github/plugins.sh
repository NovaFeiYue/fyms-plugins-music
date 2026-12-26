#!/usr/bin/env bash
# 检查和打包插件，两个工作流都用它，也可以在本机运行，要有 Docker。
#   bash .github/plugins.sh check          检查全部插件和模板；已发布的版本内容变了就报错
#   bash .github/plugins.sh pack [目录]     把还没发布的版本打包，更新索引，放进目录。不写就是 packages/
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
source .github/config.sh
command="${1:-}" target="${2:-packages}"
[[ "$command" == check || "$command" == pack ]] || { sed -n '3,4s/^# *//p' "$0"; exit 2; }

build="$(mktemp -d)"
trap 'rm -rf "$build"' EXIT

# 先安静地拉好：docker 的输出里有镜像地址，工作流的日志是公开的，密钥里给的地址不能出现在里面。
docker image inspect "$FYMS_IMAGE" > /dev/null 2>&1 || docker pull --quiet "$FYMS_IMAGE" > /dev/null 2>&1 || { echo "错误  拉不到打包用的镜像。查 .github/config.sh 和仓库密钥 FYMS_IMAGE"; exit 1; }

# 镜像不联网，源码只能读，只写得了 $build/out。
mkdir "$build/out"
fyms() {
  docker run --rm --pull never --user "$(id -u):$(id -g)" --network none --cap-drop ALL --security-opt no-new-privileges \
    -v "$PWD:/work:ro" -v "$build/out:/out" -w /work "$FYMS_IMAGE" plugin "$@"
}

mkdir "$build/new"
failed=0 changed=0

for manifest in plugins/*/plugin.json; do
  [[ -f "$manifest" ]] || continue
  dir="${manifest%/plugin.json}"
  rm -rf "$build"/out/*
  if ! fyms pack "$dir" -o /out; then
    failed=1
    continue
  fi
  package="$(basename "$build"/out/*.fyp)"
  if [[ -e "$build/new/$package" ]]; then
    echo "错误  $dir 和另一个目录的 id、版本号都一样"
    failed=1
  elif [[ ! -f "packages/$package" ]]; then
    changed=1
  elif ! cmp -s "packages/$package" "$build/out/$package"; then
    echo "错误  $dir 的内容变了，版本号还是已经发布过的。请改 plugin.json 的 version，并写更新记录"
    failed=1
  fi
  mv "$build/out/$package" "$build/new/"
done

if [[ "$command" == check ]]; then
  for manifest in templates/*/plugin.json; do
    [[ ! -f "$manifest" ]] || fyms check "${manifest%/plugin.json}" || failed=1
  done
fi
[[ "$failed" == 0 ]] || exit 1
[[ "$command" == pack ]] || exit 0

# 以前发布的原样留着，只加新的；索引由镜像在另一份上生成，只取回 index.json 和图标。
mkdir -p "$target"
for package in packages/*.fyp "$build"/new/*.fyp; do
  [[ ! -f "$package" || -f "$target/$(basename "$package")" ]] || cp "$package" "$target/"
done
if ! compgen -G "$target/*.fyp" > /dev/null; then
  echo "plugins 里还没有插件，没有东西可以发布"
  exit 1
fi
if [[ "$changed" == 0 && -f packages/index.json ]]; then
  [[ "$target" -ef packages ]] || cp -r packages/. "$target/"
  exit 0
fi
rm -rf "$build"/out/*
cp "$target"/*.fyp "$build/out/"
[[ ! -f packages/index.json ]] || cp packages/index.json "$build/out/"
[[ ! -d packages/icons ]] || cp -r packages/icons "$build/out/"
fyms index /out -name "$REPO_NAME"
cp "$build/out/index.json" "$target/"
rm -rf "$target/icons"
[[ ! -d "$build/out/icons" ]] || cp -r "$build/out/icons" "$target/"
