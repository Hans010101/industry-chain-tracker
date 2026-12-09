#!/usr/bin/env bash
# 一键启动：创建虚拟环境、安装依赖、运行
set -e
cd "$(dirname "$0")"
if [ ! -d .venv ]; then python3 -m venv .venv; fi
. .venv/bin/activate
pip install -q -r requirements.txt
[ -f .env ] || cp .env.example .env
python -m app.main
