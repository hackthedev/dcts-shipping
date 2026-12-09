#!/bin/sh
set -e

if command -v mariadbd >/dev/null 2>&1; then
    mkdir -p /run/mysqld /var/lib/mysql
    chown mysql:mysql /run/mysqld

    if [ ! -d /var/lib/mysql/mysql ]; then
        mariadb-install-db --user=mysql --datadir=/var/lib/mysql --skip-test-db
    fi

    service mariadb start

    for i in $(seq 1 30); do
        if mariadb-admin --protocol=socket ping >/dev/null 2>&1; then
            break
        fi

        if [ "$i" -eq 30 ]; then
            echo "MariaDB did not start within 30 seconds" >&2
            exit 1
        fi

        sleep 1
    done
fi

exec "$@"
