#!/usr/bin/env bash
# RoboChat 服务端「彻底清理 → 重新构建 → 迁移 → 启动 → 验证」一键脚本
#
# 适用：Linux 生产机（Docker Compose 部署）
# 用法：
#   bash scripts/server-redeploy.sh                 # 交互确认后执行
#   bash scripts/server-redeploy.sh --yes           # 跳过确认（流水线用）
#   PROJECT_DIR=/opt/robochat bash scripts/server-redeploy.sh
#
# 会删除：容器、网络、具名卷（Postgres/Redis/文件与扩展目录）、本地构建镜像、构建缓存。
# 不会删除：deploy/.env.prod、deploy/tls/、源码目录。
set -euo pipefail

PROJECT_DIR="${PROJECT_DIR:-/srv/robochat}"
COMPOSE_FILE="deploy/compose.prod.yml"
ENV_FILE="deploy/.env.prod"
SERVER_IMAGE="${ROBOCHAT_SERVER_IMAGE:-robochat-server:latest}"
TCP_TLS_IMAGE="${ROBOCHAT_TCP_TLS_IMAGE:-robochat-tcp-tls:latest}"

cd "$PROJECT_DIR"

if [ "$(id -u)" -eq 0 ]; then SUDO=""; else SUDO="sudo"; fi
DC="$SUDO docker compose -f $COMPOSE_FILE --env-file $ENV_FILE"

step() { printf '\n\033[36m==> %s\033[0m\n' "$1"; }
ok()   { printf '  \033[32m[OK]\033[0m %s\n' "$1"; }
warn() { printf '  \033[33m[!]\033[0m %s\n' "$1"; }
die()  { printf '  \033[31m[X]\033[0m %s\n' "$1"; exit 1; }

# ------------------------------------------------------------------ 0. 前置检查
step "0/8 前置检查（$PROJECT_DIR）"
[ -f "$COMPOSE_FILE" ]             || die "缺少 $COMPOSE_FILE"
[ -f "$ENV_FILE" ]                 || die "缺少 $ENV_FILE（先 cp deploy/.env.prod.example deploy/.env.prod 并填 3 个密钥）"
[ -f deploy/tls/server.crt ]       || die "缺少 deploy/tls/server.crt（tcp-tls 需要，别删 tls 目录）"
[ -f apps/server/pyproject.toml ]  || die "缺少 apps/server/pyproject.toml（源码不完整）"
ok "compose / env / tls / 源码齐全"

if [ "${1:-}" != "--yes" ]; then
  warn "即将删除全部容器、卷、镜像与数据（不可恢复）"
  ans=""
  read -r -p "  确认继续？输入 yes 回车: " ans || ans=""
  [ "${ans:-}" = "yes" ] || { echo "已取消，未做任何改动"; exit 1; }
fi

# ------------------------------------------------------------------ 1. 停止并删除
step "1/8 删除容器 / 网络 / 卷 / 本地镜像"
$DC down -v --rmi local || warn "compose down 返回非 0（可能本来就没在跑），继续兜底清理"

ids=$($SUDO docker ps -aq --filter 'name=robochat-prod' || true)
if [ -n "$ids" ]; then $SUDO docker rm -f $ids >/dev/null; ok "删除残留容器"; fi

vols=$($SUDO docker volume ls -q --filter 'name=robochat-prod_' || true)
if [ -n "$vols" ]; then $SUDO docker volume rm $vols >/dev/null; ok "删除残留卷: $(echo $vols | tr '\n' ' ')"; fi

$SUDO docker network rm robochat-prod_default >/dev/null 2>&1 || true
$SUDO docker rmi -f "$SERVER_IMAGE" "$TCP_TLS_IMAGE" >/dev/null 2>&1 || true
ok "容器 / 网络 / 卷 / 镜像已清理"

# ------------------------------------------------------------------ 2. 清构建缓存
step "2/8 清理 Docker 构建缓存（让依赖层真正重装）"
$SUDO docker builder prune -f >/dev/null
ok "构建缓存已清空"

# ------------------------------------------------------------------ 3. 复核
step "3/8 复核是否清理干净（以下三条应无输出）"
left=0
for q in \
  "$SUDO docker ps -a --format '{{.Names}}' | grep robochat" \
  "$SUDO docker volume ls --format '{{.Name}}' | grep robochat" \
  "$SUDO docker images --format '{{.Repository}}:{{.Tag}}' | grep robochat"; do
  out=$(eval "$q" || true)
  if [ -n "$out" ]; then warn "残留: $out"; left=1; fi
done
[ "$left" -eq 0 ] && ok "干净" || true

# ------------------------------------------------------------------ 4. 构建
step "4/8 从零构建镜像（server + tcp-tls）"
$DC build --no-cache server tcp-tls
ok "镜像构建完成"

# ------------------------------------------------------------------ 5. 起依赖
step "5/8 启动依赖（postgres / redis）并等待 healthy"
$DC up -d postgres redis

for i in $(seq 1 60); do
  line=$($DC ps --format '{{.Service}} {{.State}} {{.Health}}' | tr '\n' ';')
  if echo "$line" | grep -q 'postgres running healthy' && echo "$line" | grep -q 'redis running healthy'; then
    ok "postgres / redis 已 healthy"; break
  fi
  if [ "$i" -eq 60 ]; then die "依赖 120s 内未 healthy，查看：$DC logs postgres redis"; fi
  sleep 2
done

# ------------------------------------------------------------------ 6. 迁移
step "6/8 数据库迁移（alembic upgrade head）"
$DC run --rm --no-deps --entrypoint alembic server upgrade head
ok "迁移完成"

# ------------------------------------------------------------------ 7. 启动
step "7/8 启动 server + tcp-tls"
$DC up -d --no-deps server tcp-tls
ok "服务已启动"

# ------------------------------------------------------------------ 8. 验证
step "8/8 健康检查与初始凭据"
health=""
for i in $(seq 1 30); do
  health=$(curl -fsS --max-time 3 http://127.0.0.1:8000/healthz 2>/dev/null || true)
  [ -n "$health" ] && break
  sleep 2
done
if [ -n "$health" ]; then
  ok "healthz: $health"
else
  warn "healthz 未就绪，查看：$DC logs --tail=100 server"
fi

echo
$DC ps
echo
printf 'root 初始密码：'
$DC exec -T server cat /data/root-initial-password 2>/dev/null || echo "(未生成，检查 ROOT_SEED_ENABLED)"
echo
ok "完成。API 文档 http://127.0.0.1:8000/api/v1/docs"
