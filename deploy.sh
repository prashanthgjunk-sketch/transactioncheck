#!/usr/bin/env bash
set -euo pipefail

DEPLOYMENT_ID="AKfycbwHkdoRH_0jNyfXlScnGtATE1Ly1Azea0mWTWMmdz0OETHnjbqCX_QkTirR7eD9DUUIFA"
DESC="${1:-Update}"

clasp push -f
clasp deploy -i "$DEPLOYMENT_ID" --description "$DESC"

