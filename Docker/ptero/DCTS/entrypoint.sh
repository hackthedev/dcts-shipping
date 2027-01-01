#!/bin/bash
set -e

cd /home/container

REPO_URL="${GIT_REPO:-https://github.com/hackthedev/dcts-shipping.git}"
REPO_BRANCH="${GIT_BRANCH:-main}"

git config --global --add safe.directory /home/container 2>/dev/null || true

if [ ! -d ".git" ]; then
  echo "Force cloning repo..."
  rm -rf /home/container/* /home/container/.[!.]* 2>/dev/null || true
  git clone --branch "${REPO_BRANCH}" "${GIT_REPO:-https://github.com/hackthedev/dcts-shipping.git}" /home/container
else
  git fetch origin "${REPO_BRANCH}"
  git reset --hard "origin/${REPO_BRANCH}"
fi

bun --version

if [ -f "package.json" ]; then
  bun install --frozen-lockfile || bun install
fi

MODIFIED_STARTUP=$(echo "${STARTUP}" | sed -e 's/{{/${/g' -e 's/}}/}/g')
MODIFIED_STARTUP=$(eval "echo \"$MODIFIED_STARTUP\"")

echo ":/home/container$ ${MODIFIED_STARTUP}"
exec bash -lc "${MODIFIED_STARTUP}"