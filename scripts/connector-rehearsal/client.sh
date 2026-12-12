#!/bin/sh
# A lease holder inside the private network. Reads the lease URL the driver saved.
set -eu
url=$(cat "/work/$2")
case "$1" in
  read)
    test "$(psql "$url" -v ON_ERROR_STOP=1 -tAc 'SELECT count(*) FROM app.orders')" = 2
    if psql "$url" -v ON_ERROR_STOP=1 -c 'INSERT INTO app.orders (quantity) VALUES (9)' >/dev/null 2>&1; then
      echo "A read-only lease could write"; exit 1
    fi
    if psql "$url" -v ON_ERROR_STOP=1 -c 'SELECT * FROM private_data.internal_notes' >/dev/null 2>&1; then
      echo "A lease could read outside its schema"; exit 1
    fi
    echo "Lease reads app.orders, can't write, can't see private_data" ;;
  works)
    test "$(psql "$url" -tAc 'SELECT 1')" = 1
    echo "Login still works" ;;
  refused)
    if psql "$url" -tAc 'SELECT 1' >/dev/null 2>&1; then echo "A revoked login still works"; exit 1; fi
    echo "Login refused" ;;
  *) echo "unknown step $1"; exit 2 ;;
esac
