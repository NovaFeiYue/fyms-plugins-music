#!/usr/bin/env bash
# 检查和打包插件，两个工作流都用它，也可以在本机运行，要有 Docker。
#   bash .github/plugins.sh check   检查全部插件和模板；已发布的版本内容变了就报错
#   bash .github/plugins.sh pack    把还没发布的版本打包到 packages/，并更新索引
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
source .github/config.sh
command="${1:-}"
[[ "$command" == check || "$command" == pack ]] || { sed -n '3,4s/^# *//p' "$0"; exit 2; }

fyms() {
  docker run --rm --user "$(id -u):$(id -g)" -v "$PWD:/work" -w /work "$FYMS_IMAGE" plugin "$@"
}


build="$(mktemp -d .build.XXXXXX)"
trap 'rm -rf "$build"' EXIT
failed=0 changed=0

for manifest in plugins/*/plugin.json; do
  [[ -f "$manifest" ]] || continue
  dir="${manifest%/plugin.json}"
  mkdir "$build/new"
  if ! fyms pack "$dir" -o "$build/new"; then
    rm -rf "$build/new"
    failed=1
    continue
  fi
  package="$(basename "$build"/new/*.fyp)"
  if [[ -e "$build/$package" ]]; then
    echo "错误  $dir 和另一个目录的 id、版本号都一样"
    failed=1
  elif [[ ! -f "packages/$package" ]]; then
    [[ "$command" != pack ]] || { mkdir -p packages; cp "$build/new/$package" packages/; }
    changed=1
  elif ! cmp -s "packages/$package" "$build/new/$package"; then
    echo "错误  $dir 的内容变了，版本号还是已经发布过的。请改 plugin.json 的 version，并写更新记录"
    failed=1
  fi
  mv "$build/new/$package" "$build/"
  rmdir "$build/new"
done

if [[ "$command" == check ]]; then
  for manifest in templates/*/plugin.json; do
    [[ ! -f "$manifest" ]] || fyms check "${manifest%/plugin.json}" || failed=1
  done
fi
[[ "$failed" == 0 ]] || exit 1
[[ "$command" == pack ]] || exit 0
if ! compgen -G 'packages/*.fyp' > /dev/null; then
  echo "plugins 里还没有插件，没有东西可以发布"
  exit 1
fi
[[ "$changed" == 0 && -f packages/index.json ]] || fyms index packages -name "$REPO_NAME"
python3 .github/enrich.py packages # 镜像太旧，不会写图标和用途，这里补上
