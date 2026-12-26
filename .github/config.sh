# 两个工作流都读这里。

# 用户在「仓库」里看到的名字。
REPO_NAME="FYMS 音乐插件"

# 用来检查和打包的 FYMS 镜像，支持音乐和插件接口 1.8。
# 正式版还没有音乐，先用固定的标签；带它的正式版发布后换成它。
# 后面的 sha256 是镜像内容的摘要，标签被改指到别的镜像时用不了，换镜像时一起换。查摘要：docker buildx imagetools inspect 镜像:标签
# 要先用别的镜像时，在仓库的 Settings → Secrets → Actions 里加密钥 FYMS_IMAGE，工作流会用它，写法和下面一样，要带摘要；删掉就回到下面这个。
FYMS_IMAGE="${FYMS_IMAGE:-novafeiyue/fyms:sha-c8dc967@sha256:cef7f3e3c90b2451de2777af5032c3e2e0d605afc76ebd2845b5632a8a04226b}"
