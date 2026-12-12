#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 16+ is required. Install it from https://nodejs.org"
  exit 1
fi
echo "Starting BlazeOS on http://localhost:3000"
exec node server.js
