#!/bin/sh
set -eu

squid -N -f /etc/squid/squid.conf &
exec /opt/mcpsilo/venv/bin/mcpsilo-gateway
