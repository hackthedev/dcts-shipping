#!/bin/bash
set -e
sudo docker cp /root/hotfix/index.mjs dcts:/app/index.mjs
sudo docker restart dcts
sleep 12
echo "== logs =="
sudo docker logs --tail 10 dcts 2>&1 | tail -10
echo "== keys unchanged? =="
sudo docker exec dcts sh -lc 'grep -o "13645005814329602386277056513680" /app/livekit/livekit.yaml | head -1; grep -o "\"key\": \"[0-9]*\"" /app/configs/config.json'
