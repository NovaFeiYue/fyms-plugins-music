# 两个工作流都读这里。

# 用户在「仓库」里看到的名字。
REPO_NAME="FYMS 音乐插件"

# 用来检查和打包的 FYMS 镜像，要带音乐（插件接口 1.3 以上）。
# 正式版还没有音乐，先用固定的标签；带它的正式版发布后改成 latest。
FYMS_IMAGE="${FYMS_IMAGE:-renzhengfei/fyms:sha-13bc59a}"
